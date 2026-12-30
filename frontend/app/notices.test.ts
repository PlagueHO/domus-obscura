import { beforeEach, describe, expect, it } from "vitest";
import { clearNotices, getNotices, markNoticesRead, recordNotice } from "./notices";

describe("error notifications", () => {
  beforeEach(clearNotices);

  it("merges a repeated error and keeps it read, so polling cannot alert again", () => {
    recordNotice("danger", "Request failed", "Database is busy.");
    markNoticesRead();
    recordNotice("warning", "Try again later", "Provider busy.");
    recordNotice("danger", "Request failed", "Database is busy.");
    expect(getNotices().map(({ message, unread }) => [message, unread])).toEqual([
      ["Database is busy.", false],
      ["Provider busy.", true],
    ]);
  });

  it("keeps only the newest 20 errors", () => {
    for (let index = 0; index < 25; index++) {
      recordNotice("danger", "Request failed", `Error ${index}`);
    }
    expect(getNotices()).toHaveLength(20);
    expect(getNotices()[0]?.message).toBe("Error 24");
  });
});
