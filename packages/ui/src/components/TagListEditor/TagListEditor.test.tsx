// @vitest-environment jsdom
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { TagListEditor } from "./TagListEditor";

function renderEditor(
  tags: string[],
  overrides: { disabled?: boolean; suggestions?: string[] } = {},
) {
  const onChange = vi.fn();
  render(
    <TagListEditor
      addLabel="Immunities"
      suggestions={overrides.suggestions ?? ["Firearms", "Poison", "Disease"]}
      tags={tags}
      disabled={overrides.disabled ?? false}
      emptyHint="No immunities."
      onChange={onChange}
    />,
  );
  return { onChange, lastTags: () => onChange.mock.calls.at(-1)?.[0] };
}

describe("TagListEditor", () => {
  it("shows the hint when there are no tags", () => {
    renderEditor([]);
    expect(screen.getByText("No immunities.")).toBeInTheDocument();
  });

  it("adds a suggested tag", async () => {
    const user = userEvent.setup();
    const { lastTags } = renderEditor([]);

    await user.selectOptions(
      screen.getByLabelText("Immunities to add"),
      "Poison",
    );
    await user.click(screen.getByRole("button", { name: "+ Add" }));

    expect(lastTags()).toEqual(["Poison"]);
  });

  it("adds a custom tag, trimmed", async () => {
    const user = userEvent.setup();
    const { lastTags } = renderEditor([]);

    await user.type(screen.getByLabelText("Custom immunities"), "  Fire  ");
    await user.click(screen.getByRole("button", { name: "+ Custom" }));

    expect(lastTags()).toEqual(["Fire"]);
  });

  it("adds a custom tag on Enter without submitting a form", async () => {
    const user = userEvent.setup();
    const { lastTags } = renderEditor(["Firearms"]);

    await user.type(screen.getByLabelText("Custom immunities"), "Fire{Enter}");

    expect(lastTags()).toEqual(["Firearms", "Fire"]);
  });

  it("does not add a tag on an Enter that finishes an IME composition", () => {
    const { onChange } = renderEditor([]);
    const input = screen.getByLabelText("Custom immunities");

    fireEvent.change(input, { target: { value: "かみ" } });
    fireEvent.keyDown(input, { key: "Enter", keyCode: 229 });

    expect(onChange).not.toHaveBeenCalled();
  });

  it("refuses a blank tag", async () => {
    const user = userEvent.setup();
    const { onChange } = renderEditor([]);

    await user.type(screen.getByLabelText("Custom immunities"), "   ");
    await user.click(screen.getByRole("button", { name: "+ Custom" }));

    expect(onChange).not.toHaveBeenCalled();
  });

  it("refuses a duplicate tag", async () => {
    const user = userEvent.setup();
    const { onChange } = renderEditor(["Fire"]);

    await user.type(screen.getByLabelText("Custom immunities"), "Fire");
    await user.click(screen.getByRole("button", { name: "+ Custom" }));

    expect(onChange).not.toHaveBeenCalled();
  });

  it("refuses a duplicate that differs only in case", async () => {
    const user = userEvent.setup();
    const { onChange } = renderEditor(["Fire"]);

    await user.type(screen.getByLabelText("Custom immunities"), "fire");
    await user.click(screen.getByRole("button", { name: "+ Custom" }));

    expect(onChange).not.toHaveBeenCalled();
  });

  it("stops suggesting a tag applied under another casing", () => {
    renderEditor(["poison"]);
    const options = screen
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(options).not.toContain("Poison");
  });

  it("never suggests a tag that is already applied", () => {
    renderEditor(["Firearms"]);
    const options = screen
      .getAllByRole("option")
      .map((option) => option.textContent);
    expect(options).not.toContain("Firearms");
  });

  it("hides the suggestion picker once every suggestion is applied", () => {
    renderEditor(["Firearms", "Poison", "Disease"]);
    expect(
      screen.queryByLabelText("Immunities to add"),
    ).not.toBeInTheDocument();
    expect(screen.getByLabelText("Custom immunities")).toBeInTheDocument();
  });

  it("removes a tag", async () => {
    const user = userEvent.setup();
    const { lastTags } = renderEditor(["Fire", "Cold"]);

    await user.click(screen.getByRole("button", { name: "Remove Fire" }));

    expect(lastTags()).toEqual(["Cold"]);
  });

  it("adds what the picker shows after its pick was applied by other means", async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    const suggestions = ["Firearms", "Poison"];
    const { rerender } = render(
      <TagListEditor
        addLabel="Immunities"
        suggestions={suggestions}
        tags={[]}
        onChange={onChange}
      />,
    );

    // The picker was resting on "Firearms"; that tag then arrives some other
    // way (a custom entry), so the picker now shows "Poison".
    rerender(
      <TagListEditor
        addLabel="Immunities"
        suggestions={suggestions}
        tags={["Firearms"]}
        onChange={onChange}
      />,
    );

    expect(screen.getByLabelText("Immunities to add")).toHaveValue("Poison");
    await user.click(screen.getByRole("button", { name: "+ Add" }));

    expect(onChange).toHaveBeenCalledWith(["Firearms", "Poison"]);
  });

  it("shows tags but no editing controls when disabled", () => {
    renderEditor(["Fire"], { disabled: true });
    expect(screen.getByText("Fire")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "+ Custom" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Remove Fire" }),
    ).not.toBeInTheDocument();
  });

  function Stateful({
    initial,
    suggestions,
  }: {
    initial: string[];
    suggestions: string[];
  }) {
    const [tags, setTags] = useState(initial);
    return (
      <TagListEditor
        addLabel="Immunities"
        suggestions={suggestions}
        tags={tags}
        onChange={setTags}
      />
    );
  }

  it("moves focus to the neighbouring chip after a removal", async () => {
    const user = userEvent.setup();
    render(<Stateful initial={["Fire", "Cold", "Acid"]} suggestions={[]} />);
    await user.click(screen.getByRole("button", { name: "Remove Cold" }));
    expect(screen.getByRole("button", { name: "Remove Acid" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Remove Acid" }));
    expect(screen.getByRole("button", { name: "Remove Fire" })).toHaveFocus();
  });

  it("moves focus to the custom field when the last chip is removed", async () => {
    const user = userEvent.setup();
    render(<Stateful initial={["Fire"]} suggestions={[]} />);
    await user.click(screen.getByRole("button", { name: "Remove Fire" }));
    expect(screen.getByLabelText("Custom immunities")).toHaveFocus();
  });

  it("moves focus to the custom field when the last suggestion is added", async () => {
    const user = userEvent.setup();
    render(<Stateful initial={[]} suggestions={["Poison"]} />);
    await user.click(screen.getByRole("button", { name: "+ Add" }));
    expect(screen.getByLabelText("Custom immunities")).toHaveFocus();
  });
});
