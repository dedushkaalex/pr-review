import "dotenv/config";
import * as t from "io-ts";
import { HttpUrl } from "./validate.js";
import { pipe } from "fp-ts/lib/function.js";
import * as E from "fp-ts/lib/Either.js";
import { NumberFromString } from "io-ts-types";


const IOEnv = t.type(
  {
    WEBHOOK_PROXY_URL: HttpUrl,
    APP_ID: NumberFromString,
    PRIVATE_KEY: t.string,
    WEBHOOK_SECRET: t.string,
    GITHUB_CLIENT_ID: t.string,
    GITHUB_CLIENT_SECRET: t.string,
    BASE_URL: HttpUrl,
    MODEL: t.string,
    API_KEY: t.string,
    PROMPT: t.string,
    LANGUAGE: t.union([t.literal('ru'), t.literal('en'), t.undefined])
  },
  "IOEnv"
);

const getMessageOfErrors = (errors: t.ValidationError[] = []) => {
  return errors.reduce((obj, currentError) => {
    const key = currentError.context[1].key;
    if (key) {
      const expectedType = currentError.context[1]?.type?.name || "unknown";
      const value = JSON.stringify(currentError.value);
      obj[key] = `Ошибка: ожидался тип '${expectedType}', но получено ${value}.`;
    }
    return obj;
  }, {} as Record<string, string>);
};
export type Config = t.TypeOf<typeof IOEnv>;

type ValidationErrors = string[];

export const validateEnv = (env: unknown): E.Either<ValidationErrors, Config> => {
  const allKeys = Object.keys(IOEnv.props);
  return pipe(
    IOEnv.decode(env),
    E.mapLeft(
      (errors) => {
        const errorMessages = getMessageOfErrors(errors);
        return allKeys.map((key) => {
          if (errorMessages[key]) {
            return `${key}: ${errorMessages[key]}`;
          }
          return `${key}: OK`;
        });
      }
    )
  );
};
