import * as t from "io-ts";

export const HttpUrl = t.refinement(
  t.string,
  (s): s is string => {
    try {
      const url = new URL(s);
      return url.protocol === "http:" || url.protocol === "https:";
    } catch {
      return false;
    }
  },
  "HttpUrl"
);
