import { Context } from "probot";
import * as RTE from "fp-ts/lib/ReaderTaskEither.js";
import * as TE from "fp-ts/lib/TaskEither.js";
import { AppEnvironmentDependencies } from "../../config/environment.types.js";
import { pipe } from "fp-ts/lib/function.js";
import { Chat } from "../../features/chat/chat.js";

const PERPLEXITY_KEY = "PERPLEXITY_KEY";

const getGithubVariables = (context: Context) => {
  const repo = context.repo();

  const getVariableTask = TE.tryCatch(
    () =>
      context.octokit.request(
        "GET /repos/{owner}/{repo}/actions/variables/{name}",
        {
          owner: repo.owner,
          repo: repo.repo,
          name: PERPLEXITY_KEY,
        }
      ),
    (reason) => new Error(`Не удалось получить переменную: ${reason}`)
  );

  const commentOnFailure = (error: Error): TE.TaskEither<Error, never> => {
    const issue_number = context.pullRequest().pull_number;

    if (!issue_number) {
      return TE.left(error);
    }

    const createCommentTask = TE.tryCatch(
      () =>
        context.octokit.issues.createComment({
          repo: repo.repo,
          owner: repo.owner,
          issue_number: issue_number,
          body: `Seems you are using me but didn't get PERPLEXITY_KEY seted in Variables/Secrets for this repo. you could follow [readme](https://github.com/anc95/ChatGPT-CodeReview) for more information`,
        }),
      (reason) => new Error(`Не удалось создать комментарий: ${reason}`)
    );

    return pipe(
      createCommentTask,
      TE.chain(() => TE.left(error))
    );
  };

  return pipe(getVariableTask, TE.orElseW(commentOnFailure));
};

export const loadChat = (
  context: Context
):  RTE.ReaderTaskEither<AppEnvironmentDependencies, Error, Chat> =>
  pipe(
    RTE.fromTaskEither(getGithubVariables(context)),
    RTE.chainW(({data}) => pipe(
      RTE.ask<AppEnvironmentDependencies>(),
      RTE.map((env) => new Chat(data.value, env))
    ))
  );
