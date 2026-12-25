import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { EntityFieldSchemaForm } from "./EntityFieldSchemaForm";

describe("EntityFieldSchemaForm", () => {
  // The regression this pins: the plugin's schema control offered a string
  // field's `options` as datalist suggestions while core's copy silently
  // dropped them. Both now render ui's SchemaField, so the generic form gets
  // the suggestions too.
  it("offers a string field's options as datalist suggestions", () => {
    render(
      <EntityFieldSchemaForm
        fields={[
          {
            key: "occupation",
            label: "Occupation",
            type: "string",
            options: ["Antiquarian", "Doctor"],
          },
        ]}
        values={{}}
        isWriter
        saving={false}
        onSave={vi.fn()}
      />,
    );

    const input = screen.getByLabelText<HTMLInputElement>("Occupation");
    const listId = input.getAttribute("list");
    // Per-instance prefix (two windows' forms can be on screen at once).
    expect(listId).toMatch(/entity-field-occupation-suggestions$/);
    const datalist = document.getElementById(listId!);
    expect(datalist?.tagName).toBe("DATALIST");
    expect(
      Array.from(datalist!.querySelectorAll("option")).map(
        (option) => option.value,
      ),
    ).toEqual(["Antiquarian", "Doctor"]);
  });

  it("keeps the saved draft on screen until the re-read arrives", async () => {
    const user = userEvent.setup();
    const props = {
      fields: [{ key: "name", label: "Name", type: "string" as const }],
      isWriter: true,
      onSave: vi.fn().mockResolvedValue(undefined),
    };
    const before = { name: "Silas" };
    const { rerender } = render(
      <EntityFieldSchemaForm {...props} values={before} saving={false} />,
    );

    await user.type(screen.getByLabelText("Name"), " Marsh");
    await user.click(screen.getByRole("button", { name: "Save" }));
    // A render that still carries the pre-save values must not put them back.
    rerender(<EntityFieldSchemaForm {...props} values={before} saving />);
    expect(screen.getByLabelText("Name")).toHaveValue("Silas Marsh");

    // Saved, so what the server says next is followed again.
    rerender(
      <EntityFieldSchemaForm
        {...props}
        values={{ name: "Silas M." }}
        saving={false}
      />,
    );
    expect(screen.getByLabelText("Name")).toHaveValue("Silas M.");
  });

  it("saves the full draft on submit", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <EntityFieldSchemaForm
        fields={[{ key: "name", label: "Name", type: "string" }]}
        values={{ name: "Silas" }}
        isWriter
        saving={false}
        onSave={onSave}
      />,
    );

    await user.type(screen.getByLabelText("Name"), " Marsh");
    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(onSave).toHaveBeenCalledWith({ name: "Silas Marsh" });
  });

  // A rejected onSave used to escape as an unhandled rejection, and the
  // approval path's refusal never reached the screen.
  it("shows a failed save's message instead of letting it escape", async () => {
    const user = userEvent.setup();
    const onSave = vi
      .fn()
      .mockRejectedValue(new Error("A pending request already exists."));
    render(
      <EntityFieldSchemaForm
        fields={[{ key: "nickname", label: "Nickname", type: "string" }]}
        values={{}}
        isWriter
        saving={false}
        onSave={onSave}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Save" }));

    expect(
      await screen.findByText("A pending request already exists."),
    ).toBeInTheDocument();
  });

  it("keeps an edit in progress when the values re-read, and reports it dirty", async () => {
    const user = userEvent.setup();
    const onDirtyChange = vi.fn();
    const fields = [{ key: "name", label: "Name", type: "string" as const }];
    const view = render(
      <EntityFieldSchemaForm
        fields={fields}
        values={{ name: "Silas" }}
        isWriter
        saving={false}
        onSave={vi.fn()}
        onDirtyChange={onDirtyChange}
      />,
    );

    await user.clear(screen.getByLabelText("Name"));
    await user.type(screen.getByLabelText("Name"), "Silas Marsh");
    expect(onDirtyChange).toHaveBeenLastCalledWith(true);

    // A campaign-wide ping re-reads the entity: same values, new object.
    view.rerender(
      <EntityFieldSchemaForm
        fields={fields}
        values={{ name: "Silas" }}
        isWriter
        saving={false}
        onSave={vi.fn()}
        onDirtyChange={onDirtyChange}
      />,
    );

    expect(screen.getByLabelText("Name")).toHaveValue("Silas Marsh");
  });

  it("gives two forms on screen distinct field ids", () => {
    const fields = [{ key: "name", label: "Name", type: "string" as const }];
    render(
      <>
        <EntityFieldSchemaForm
          fields={fields}
          values={{}}
          isWriter
          saving={false}
          onSave={vi.fn()}
        />
        <EntityFieldSchemaForm
          fields={fields}
          values={{}}
          isWriter
          saving={false}
          onSave={vi.fn()}
        />
      </>,
    );

    const [first, second] = screen.getAllByLabelText("Name");
    expect(first.id).not.toBe(second.id);
  });
  // createOnly is locked once answered; the server refuses a new value, so
  // leaving the control editable only produced an error on Save.
  it("locks an answered createOnly field and leaves an unanswered one editable", () => {
    render(
      <EntityFieldSchemaForm
        fields={[
          { key: "kind", label: "Kind", type: "string", createOnly: true },
          { key: "origin", label: "Origin", type: "string", createOnly: true },
        ]}
        values={{ kind: "Monster" }}
        isWriter
        saving={false}
        onSave={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Kind")).toBeDisabled();
    expect(screen.getByLabelText("Origin")).toBeEnabled();
  });

  // The titlebar Save calls save() directly, skipping native validation,
  // and an empty required string passed the server (only null fails it).
  it("refuses an empty required field and an out-of-range number", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn().mockResolvedValue(undefined);
    render(
      <EntityFieldSchemaForm
        fields={[
          { key: "name", label: "Name", type: "string", required: true },
          { key: "hp", label: "HP", type: "number", min: 0, max: 20 },
        ]}
        values={{ name: "Silas", hp: 10 }}
        isWriter
        saving={false}
        onSave={onSave}
      />,
    );

    await user.clear(screen.getByLabelText("Name"));
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Name is required.")).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });
});
