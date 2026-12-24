import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { WindowBadge } from "./WindowBadge";
import styles from "./WindowBadge.module.css";

describe("WindowBadge", () => {
  it("renders nothing without a badge, so surfaces can drop it in blind", () => {
    const { container } = render(
      <WindowBadge badge={undefined} noun="messages" />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing for a zero count", () => {
    const { container } = render(
      <WindowBadge badge={{ count: 0, capped: false }} noun="messages" />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("names the count for a screen reader", () => {
    render(<WindowBadge badge={{ count: 3, capped: false }} noun="messages" />);

    expect(screen.getByLabelText("3 unread messages")).toHaveTextContent("3");
  });

  it("marks a capped count with a trailing +", () => {
    render(<WindowBadge badge={{ count: 99, capped: true }} noun="messages" />);

    expect(screen.getByLabelText("99+ unread messages")).toHaveTextContent(
      "99+",
    );
  });

  // The taskbar's button strip scrolls, and a non-visible overflow on one axis
  // makes the other one clip too — so the corner placement lost the pip's top
  // edge there. The inline variant is what the taskbar passes instead; keeping
  // the two distinguishable is the whole point of the prop.
  describe("placement", () => {
    it("straddles the corner by default", () => {
      render(
        <WindowBadge badge={{ count: 1, capped: false }} noun="messages" />,
      );

      expect(screen.getByLabelText("1 unread messages")).not.toHaveClass(
        styles.inline,
      );
    });

    // The default placement contributes no class, and the className used to be
    // built by template literal, so it always ended in a stray space —
    // harmless to render, but it means `className` never equals what you'd
    // assert against and a `.split(" ")` over it yields an empty token. `cx`
    // drops the falsy branch instead; this pins that so a future edit doesn't
    // reintroduce it.
    it("emits no empty class token for the default placement", () => {
      render(
        <WindowBadge badge={{ count: 1, capped: false }} noun="messages" />,
      );

      expect(screen.getByLabelText("1 unread messages").className).toBe(
        styles.badge,
      );
    });

    it("sits in the flow when asked to", () => {
      render(
        <WindowBadge
          badge={{ count: 1, capped: false }}
          noun="messages"
          placement="inline"
        />,
      );

      expect(screen.getByLabelText("1 unread messages")).toHaveClass(
        styles.inline,
      );
    });
  });
});
