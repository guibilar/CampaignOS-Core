import { render, fireEvent } from "@testing-library/react";
import { FileText } from "lucide-react";
import { describe, expect, it } from "vitest";

import { ExplorerThumb } from "./ExplorerThumb";

describe("ExplorerThumb", () => {
  function renderThumb(image: string | null) {
    return render(
      <ExplorerThumb
        image={image}
        icon={FileText}
        iconSize={16}
        size={48}
        className="thumb"
      />,
    );
  }

  it("falls back to the glyph when the upload will not load", () => {
    const { container } = renderThumb("/uploads/gone.png");

    fireEvent.error(container.querySelector("img")!);

    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("svg")).not.toBeNull();
  });

  it("tries again when the item is handed a different image", () => {
    const { container, rerender } = renderThumb("/uploads/gone.png");
    fireEvent.error(container.querySelector("img")!);
    expect(container.querySelector("img")).toBeNull();

    // A deleted upload replaced, or a transient failure during lazy loading:
    // pinning the fallback to the component rather than to the src that
    // failed would keep the glyph forever.
    rerender(
      <ExplorerThumb
        image="/uploads/fresh.png"
        icon={FileText}
        iconSize={16}
        size={48}
        className="thumb"
      />,
    );

    expect(container.querySelector("img")).not.toBeNull();
  });

  it("keeps the glyph while the same failed src is still there", () => {
    const { container, rerender } = renderThumb("/uploads/gone.png");
    fireEvent.error(container.querySelector("img")!);

    rerender(
      <ExplorerThumb
        image="/uploads/gone.png"
        icon={FileText}
        iconSize={16}
        size={48}
        className="thumb"
      />,
    );

    expect(container.querySelector("img")).toBeNull();
  });
});
