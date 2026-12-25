import { describe, expect, it } from "vitest";
import { parseYoutubeVideoId } from "./youtubeUrl";

describe("parseYoutubeVideoId", () => {
  it.each([
    ["bare 11-char id", "dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["watch URL", "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    [
      "watch URL with extra query params",
      "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PL123&t=42s",
      "dQw4w9WgXcQ",
    ],
    ["youtu.be short URL", "https://youtu.be/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["embed URL", "https://www.youtube.com/embed/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    [
      "URL without protocol scheme normalized by the caller",
      "https://youtube.com/watch?v=dQw4w9WgXcQ",
      "dQw4w9WgXcQ",
    ],
    ["shorts URL", "https://www.youtube.com/shorts/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    [
      "mobile shorts URL with query",
      "https://m.youtube.com/shorts/dQw4w9WgXcQ?feature=share",
      "dQw4w9WgXcQ",
    ],
    [
      "youtube-nocookie embed URL",
      "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ",
      "dQw4w9WgXcQ",
    ],
    [
      "live URL",
      "https://www.youtube.com/live/dQw4w9WgXcQ?si=x",
      "dQw4w9WgXcQ",
    ],
    [
      "YouTube Music URL",
      "https://music.youtube.com/watch?v=dQw4w9WgXcQ",
      "dQw4w9WgXcQ",
    ],
    ["URL without a scheme", "youtube.com/watch?v=dQw4w9WgXcQ", "dQw4w9WgXcQ"],
    ["short URL without a scheme", "youtu.be/dQw4w9WgXcQ", "dQw4w9WgXcQ"],
  ])("parses a %s", (_label, input, expected) => {
    const result = parseYoutubeVideoId(input);
    expect(result).toEqual({ ok: true, value: expected });
  });

  it.each([
    ["empty input", ""],
    ["whitespace only", "   "],
    ["a non-YouTube URL", "https://example.com/watch?v=dQw4w9WgXcQ"],
    ["a YouTube channel URL", "https://www.youtube.com/@someChannel"],
    ["a too-short id", "abc123"],
    ["not a URL and not an id", "definitely not a video"],
    ["a lookalike host", "https://youtube.com.evil.example/shorts/dQw4w9WgXcQ"],
    [
      "a nocookie look-alike",
      "https://evil-youtube-nocookie.com/embed/dQw4w9WgXcQ",
    ],
    [
      "a nocookie watch URL",
      "https://www.youtube-nocookie.com/watch?v=dQw4w9WgXcQ",
    ],
    ["a shorts URL with a bad id", "https://www.youtube.com/shorts/short"],
  ])("rejects %s", (_label, input) => {
    const result = parseYoutubeVideoId(input);
    expect(result.ok).toBe(false);
  });
});
