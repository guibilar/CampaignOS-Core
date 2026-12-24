import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import MDEditor from "@uiw/react-md-editor";
import rehypeSanitize from "rehype-sanitize";

import { NoteContent } from "./NoteContent";
import { rehypeNoteLinks } from "../lib/noteMarkdownPlugin";

const TARGETS = {
  entities: [{ id: "e-1", name: "Carlos Mendoza" }],
  notes: [{ id: "n-1", title: "Session 1 recap" }],
};

function renderContent(content: string) {
  const onOpenEntity = vi.fn();
  const onOpenNote = vi.fn();
  render(
    <NoteContent
      content={content}
      targets={TARGETS}
      onOpenEntity={onOpenEntity}
      onOpenNote={onOpenNote}
    />,
  );
  return { onOpenEntity, onOpenNote };
}

describe("NoteContent", () => {
  it("renders the note's markdown", () => {
    renderContent("# Heading\n\nSome **bold** prose.");

    expect(
      screen.getByRole("heading", { name: "Heading" }),
    ).toBeInTheDocument();
    expect(screen.getByText("bold")).toBeInTheDocument();
  });

  it("opens the entity window when an entity wiki link is clicked", async () => {
    const user = userEvent.setup();
    const { onOpenEntity, onOpenNote } = renderContent(
      "Met [[Carlos Mendoza]].",
    );

    await user.click(screen.getByRole("link", { name: "Carlos Mendoza" }));

    expect(onOpenEntity).toHaveBeenCalledWith("e-1");
    expect(onOpenNote).not.toHaveBeenCalled();
  });

  it("opens the note window when a note wiki link is clicked", async () => {
    const user = userEvent.setup();
    const { onOpenEntity, onOpenNote } = renderContent(
      "See [[Session 1 recap]]",
    );

    await user.click(screen.getByRole("link", { name: "Session 1 recap" }));

    expect(onOpenNote).toHaveBeenCalledWith("n-1");
    expect(onOpenEntity).not.toHaveBeenCalled();
  });

  it("renders an unresolvable reference without navigating anywhere", async () => {
    const user = userEvent.setup();
    const { onOpenEntity, onOpenNote } = renderContent("[[Nobody]] was there.");

    const link = screen.getByRole("link", { name: "Nobody" });
    expect(link).toHaveAttribute("href", "#sf-link:unresolved");

    await user.click(link);

    expect(onOpenEntity).not.toHaveBeenCalled();
    expect(onOpenNote).not.toHaveBeenCalled();
  });

  it("leaves ordinary links to the browser", async () => {
    const user = userEvent.setup();
    const { onOpenEntity, onOpenNote } = renderContent(
      "[docs](https://example.com)",
    );

    await user.click(screen.getByRole("link", { name: "docs" }));

    expect(onOpenEntity).not.toHaveBeenCalled();
    expect(onOpenNote).not.toHaveBeenCalled();
  });
});

describe("NoteContent sanitization", () => {
  function renderRaw(content: string) {
    return render(<NoteContent content={content} targets={TARGETS} />)
      .container;
  }

  it("strips javascript: link hrefs", () => {
    const container = renderRaw("[click me](javascript:alert(1))");

    for (const anchor of container.querySelectorAll("a")) {
      const href = (anchor.getAttribute("href") ?? "").toLowerCase();
      expect(href.startsWith("javascript:")).toBe(false);
    }
    expect(container.innerHTML.toLowerCase()).not.toContain("javascript:");
  });

  it("strips data: link hrefs", () => {
    const container = renderRaw(
      "[x](data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==)",
    );

    for (const anchor of container.querySelectorAll("a")) {
      const href = (anchor.getAttribute("href") ?? "").toLowerCase();
      expect(href.startsWith("data:")).toBe(false);
    }
  });

  it("does not render raw <script> or <iframe> as live elements", () => {
    const container = renderRaw(
      "before\n\n<script>window.__xss = 1</script>\n\n" +
        '<iframe src="https://evil.com"></iframe>\n\nafter',
    );

    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector("iframe")).toBeNull();
    expect(container.textContent).toContain("before");
    expect(container.textContent).toContain("after");
  });

  it("keeps a normal external link's href intact after sanitization", () => {
    render(<NoteContent content="[open](https://ok.com)" targets={TARGETS} />);

    expect(screen.getByRole("link", { name: "open" })).toHaveAttribute(
      "href",
      "https://ok.com",
    );
  });

  // The output-based tests above all pass just as well with rehype-sanitize
  // removed *if* one also believes the (previously written, and false) claim
  // that rehype-raw isn't in this pipeline. It is — @uiw/react-markdown-preview
  // prepends it unconditionally — so rehype-sanitize is the single control, and
  // this asserts it is actually handed to the renderer. A maintainer deleting
  // the prop as redundant fails here rather than in production.
  it("passes rehype-sanitize to the markdown renderer", () => {
    const seen: Array<Record<string, unknown>> = [];
    // Swapped by hand rather than with vi.spyOn: MDEditor.Markdown is a
    // forwardRef exotic object, not a function, which spyOn refuses.
    const holder = MDEditor as unknown as { Markdown: unknown };
    const original = holder.Markdown;
    holder.Markdown = (props: Record<string, unknown>) => {
      seen.push(props);
      return null;
    };

    try {
      render(<NoteContent content="hello" targets={TARGETS} />);
    } finally {
      holder.Markdown = original;
    }

    expect(seen).toHaveLength(1);
    // The sanitizer first; anything after it may only narrow what survived.
    expect(seen[0].rehypePlugins).toEqual([rehypeSanitize, rehypeNoteLinks]);
    // skipHtml would append a *second* rehype-raw after our sanitizer
    // (esm/preview.js), undoing it. Leaving it unset is the safe state.
    expect(seen[0].skipHtml).toBeUndefined();
  });

  // Pins the invariant the corrected comment describes: raw HTML in a note
  // body really is parsed into live DOM (rehype-raw runs before our plugins),
  // it is not dropped at parse time. If this ever starts failing, the pipeline
  // changed and the reasoning above the rehypePlugins prop needs rechecking.
  it("does parse raw HTML into real elements — sanitization is what tames it", () => {
    const container = renderRaw("plain <em>emphasis</em> here");

    expect(container.querySelector("em")?.textContent).toBe("emphasis");
  });

  // The concrete payload the false comment made thinkable: rehype-raw has
  // already turned this into a real <img> element by the time our plugins run,
  // so only rehype-sanitize stops the onerror handler reaching the DOM.
  it("strips event-handler attributes from raw HTML in a note body", () => {
    const container = renderRaw(
      'before\n\n<img src="x" onerror="window.__xss = 1">\n\nafter',
    );

    for (const img of container.querySelectorAll("img")) {
      expect(img.getAttribute("onerror")).toBeNull();
    }
    expect(container.innerHTML.toLowerCase()).not.toContain("onerror");
    expect(container.textContent).toContain("before");
    expect(container.textContent).toContain("after");
  });

  it("keeps wiki links working alongside sanitization", async () => {
    const user = userEvent.setup();
    const onOpenEntity = vi.fn();

    render(
      <NoteContent
        content="Met [[Carlos Mendoza]] near a <script>bad()</script>."
        targets={TARGETS}
        onOpenEntity={onOpenEntity}
      />,
    );

    const link = screen.getByRole("link", { name: "Carlos Mendoza" });
    expect(link.getAttribute("href")).toBe("#sf-link:entity:e-1");

    await user.click(link);
    expect(onOpenEntity).toHaveBeenCalledWith("e-1");
  });

  it("opens absolute links in a new tab without a referrer", () => {
    render(
      <NoteContent
        content="See [the wiki](https://example.com/page)."
        targets={TARGETS}
      />,
    );

    const link = screen.getByRole("link", { name: "the wiki" });
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer nofollow");
  });

  it("drops off-site images and resolves upload images against the API", () => {
    const { container } = render(
      <NoteContent
        content={
          "![pixel](https://tracker.example/p.gif)\n\n![map](/uploads/n-1/map.png)"
        }
        targets={TARGETS}
      />,
    );

    const sources = Array.from(container.querySelectorAll("img")).map((img) =>
      img.getAttribute("src"),
    );
    expect(sources.some((src) => src?.includes("tracker.example"))).toBe(false);
    expect(sources.some((src) => src?.endsWith("/uploads/n-1/map.png"))).toBe(
      true,
    );
  });

  it("points in-page links at the sanitizer's prefixed ids and drops empty heading anchors", () => {
    const { container } = render(
      <NoteContent
        content={"# Rules\n\nJump to [rules](#rules)."}
        targets={TARGETS}
      />,
    );

    expect(container.querySelector("#user-content-rules")).not.toBeNull();
    expect(
      screen.getByRole("link", { name: "rules" }).getAttribute("href"),
    ).toBe("#user-content-rules");
    for (const anchor of container.querySelectorAll("a")) {
      expect(anchor.textContent?.trim()).not.toBe("");
    }
  });

  it("swallows a wiki-shaped href that names nothing", async () => {
    const user = userEvent.setup();
    const { onOpenEntity, onOpenNote } = renderContent("[odd](#sf-link:notes)");

    await user.click(screen.getByRole("link", { name: "odd" }));

    expect(onOpenNote).not.toHaveBeenCalled();
    expect(onOpenEntity).not.toHaveBeenCalled();
  });
});

describe("NoteContent link and image hardening", () => {
  function hrefOf(content: string, name: string) {
    render(<NoteContent content={content} targets={TARGETS} />);
    return screen.queryByRole("link", { name });
  }

  it.each([
    ["protocol-relative", "[login](//evil.example/login)"],
    ["slash-backslash", '<a href="/\\evil.example/x">login</a>'],
    ["double backslash", '<a href="\\\\evil.example">login</a>'],
    ["backslash-slash", '<a href="\\/evil.example">login</a>'],
  ])("renders a %s href as plain text", (_label, content) => {
    const { container } = render(
      <NoteContent content={content} targets={TARGETS} />,
    );
    expect(screen.queryByRole("link", { name: "login" })).toBeNull();
    expect(container.textContent).toContain("login");
    expect(container.innerHTML).not.toContain("evil.example");
  });

  it("opens a same-origin path in a new tab, never in place", () => {
    const link = hrefOf("[home](/dashboard)", "home");
    expect(link?.getAttribute("href")).toBe(
      `${window.location.origin}/dashboard`,
    );
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer nofollow");
  });

  it("opens a bare relative path in a new tab against the app origin", () => {
    const link = hrefOf("[rel](campaigns/1)", "rel");
    expect(link?.getAttribute("href")).toBe(
      `${window.location.origin}/campaigns/1`,
    );
    expect(link?.getAttribute("target")).toBe("_blank");
  });

  it("opens a cross-origin link in a new tab without a referrer", () => {
    const link = hrefOf("[ext](https://example.com/a)", "ext");
    expect(link?.getAttribute("target")).toBe("_blank");
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer nofollow");
  });

  it.each([
    "/uploads/../graphql?query=x",
    "/uploads/%2e%2e/graphql",
    "/uploads/..%2fgraphql",
    "/shared-images/../../graphql",
    "//evil.example/uploads/a.png",
    "/\\evil.example/uploads/a.png",
  ])("drops an image whose src escapes the upload prefix: %s", (src) => {
    const { container } = render(
      <NoteContent content={`![x](<${src}>)`} targets={TARGETS} />,
    );
    expect(container.querySelector("img")).toBeNull();
  });

  it("keeps an ordinary upload image", () => {
    const { container } = render(
      <NoteContent content="![x](/uploads/n-1/a.png)" targets={TARGETS} />,
    );
    expect(container.querySelector("img")?.getAttribute("src")).toMatch(
      /\/uploads\/n-1\/a\.png$/,
    );
  });

  it("does not throw on a malformed percent-encoded in-page link", async () => {
    const user = userEvent.setup();
    render(<NoteContent content="[bad](#100%)" targets={TARGETS} />);
    await user.click(screen.getByRole("link", { name: "bad" }));
  });
});
