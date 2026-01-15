import { Context, Probot } from 'probot';
import * as RTE from 'fp-ts/lib/ReaderTaskEither.js';
import * as TE from 'fp-ts/lib/TaskEither.js';
import * as E from 'fp-ts/lib/Either.js';
import { pipe } from 'fp-ts/lib/function.js';
import { loadChat } from './robot.js'; // Наша fp-ts версия loadChat
import { AppEnvironmentDependencies } from '../../config/environment.types.js';
import { Config, validateEnv } from '../../config/getConfig.js';
import { Chat } from '../../features/chat/chat.js';
import { minimatch } from 'minimatch';

// --- Вспомогательная функция для обертывания существующей императивной логики в TaskEither ---
const handlePullRequestImperativeLogic = (
  context: Context<"pull_request">,
  config: Config,
  chat: Chat
): TE.TaskEither<Error, string> =>
  TE.tryCatch(
    async () => {
      const repo = context.repo();

      if (!chat) {
        context.log.info('Chat initialized failed (should not happen)');
        return 'no chat';
      }

      const pull_request = context.payload.pull_request;

      context.log.debug({ pull_request }, 'pull_request details');

      if (pull_request.state === 'closed' || pull_request.locked) {
        context.log.info('invalid event payload');
        return 'invalid event payload';
      }

      const target_label = (config as any).TARGET_LABEL;
      if (
        target_label &&
        (!pull_request.labels?.length ||
          pull_request.labels.every((label) => label.name !== target_label))
      ) {
        context.log.info('no target label attached');
        return 'no target label attached';
      }

      const data = await context.octokit.repos.compareCommits({
        owner: repo.owner,
        repo: repo.repo,
        base: context.payload.pull_request.base.sha,
        head: context.payload.pull_request.head.sha,
      });

      let { files: changedFiles, commits } = data.data;

      context.log.debug(
        {
          base: context.payload.pull_request.base.sha,
          head: context.payload.pull_request.head.sha,
        },
        "compareCommits"
      );
      context.log.debug({ commits }, "compareCommits.commits");
      context.log.debug({ changedFiles }, "compareCommits.files");

      if (context.payload.action === 'synchronize' && commits.length >= 2) {
        const {
          data: { files },
        } = await context.octokit.repos.compareCommits({
          owner: repo.owner,
          repo: repo.repo,
          base: commits[commits.length - 2].sha,
          head: commits[commits.length - 1].sha,
        });

        changedFiles = files;
      }

      const ignoreList = ((config as any).IGNORE || (config as any).ignore || '')
        .split('\n')
        .filter((v: string) => v !== '');
      const ignorePatterns = ((config as any).IGNORE_PATTERNS || '').split(',').filter((v: string) => Boolean(v.trim()));
      const includePatterns = ((config as any).INCLUDE_PATTERNS || '').split(',').filter((v: string) => Boolean(v.trim()));

      context.log.debug({ ignoreList }, 'ignoreList');
      context.log.debug({ ignorePatterns }, 'ignorePatterns');
      context.log.debug({ includePatterns }, 'includePatterns');

      changedFiles = changedFiles?.filter((file) => {
        if (!file.contents_url) return false;
        const url = new URL(file.contents_url);
        const pathname = decodeURIComponent(url.pathname);
        if (includePatterns.length) {
          return matchPatterns(includePatterns, pathname);
        }
        if (ignoreList.includes(file.filename)) {
          return false;
        }
        if (ignorePatterns.length) {
          return !matchPatterns(ignorePatterns, pathname);
        }
        return true;
      });

      if (!changedFiles?.length) {
        context.log.info('no change found');
        return 'no change';
      }

      console.time('gpt cost');

      const ress = [];

      for (let i = 0; i < changedFiles.length; i++) {
        const file = changedFiles[i];
        const patch = file.patch || '';

        if (file.status !== 'modified' && file.status !== 'added') {
          continue;
        }

        if (!patch || patch.length > (config as any).MAX_PATCH_LENGTH) {
          context.log.info(
            `${file.filename} skipped caused by its diff is too large`
          );
          continue;
        }
        try {
          const res = await chat?.codeReview(patch);
          if (res && !res.lgtm && !!res.review_comment) {
            ress.push({
              path: file.filename,
              body: res.review_comment,
              position: patch.split('\n').length - 1,
            });
          }
        } catch (e: unknown) {
          context.log.info({ error: e, filename: file.filename }, `review failed`);
          throw e;
        }
      }
      try {
        await context.octokit.pulls.createReview({
          repo: repo.repo,
          owner: repo.owner,
          pull_number: context.pullRequest().pull_number,
          body: ress.length ? "Code review by ChatGPT" : "LGTM 👍",
          event: 'COMMENT',
          commit_id: commits[commits.length - 1].sha,
          comments: ress,
        });
      } catch (e: unknown) {
        context.log.info({ error: e }, `Failed to create review`);
        throw e;
      }

      console.timeEnd('gpt cost');
      context.log.info(
        { url: context.payload.pull_request.html_url },
        'successfully reviewed'
      );

      return 'success';
    },
    (reason) => new Error(String(reason))
  );

export const robot = (app: Probot) => {
  const configResult = validateEnv(process.env);
  const config = E.getOrElse<string[], Config>(() => {
    app.log.error("Критическая ошибка: Валидация окружения провалена.");
    process.exit(1);
  })(configResult);
  const appDependencies: AppEnvironmentDependencies = { config };

  app.on(
    ['pull_request.opened', 'pull_request.synchronize'],
    async (context) => {
      context.log.info("Запуск обработки Pull Request...");

      const mainFlowRTE = pipe(
        loadChat(context),
        RTE.chainW(chat =>
          RTE.fromTaskEither(
            handlePullRequestImperativeLogic(context, config, chat)
          )
        )
      );

      const result = await mainFlowRTE(appDependencies)();

      pipe(
        result,
        E.fold(
          (error: Error) => {
            context.log.warn({ error }, `Обработка остановлена: ${error.message}`);
          },
          (successMessage) => {
            context.log.info(`Обработка завершена успешно: ${successMessage}`);
          }
        )
      );
    }
  );
};

const matchPatterns = (patterns: string[], path: string) => {
  return patterns.some((pattern) => {
    try {
      return minimatch(path, pattern.startsWith('/') ? "**" + pattern : pattern.startsWith("**") ? pattern : "**/" + pattern);
    } catch {
      try {
        return new RegExp(pattern).test(path);
      } catch (e) {
        return false;
      }
    }
  });
};
