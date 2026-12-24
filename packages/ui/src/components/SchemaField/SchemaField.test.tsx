// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { EntityFieldSchema } from "@campaignos/plugin-sdk";

import { SchemaField } from "./SchemaField";

function renderField(
  field: EntityFieldSchema,
  value: string | number | boolean | null = null,
  disabled = false,
) {
  const onChange = vi.fn();
  const { container } = render(
    <SchemaField
      id={`f-${field.key}`}
      field={field}
      value={value}
      disabled={disabled}
      onChange={onChange}
      ariaLabel={field.label}
    />,
  );
  return { onChange, container };
}

describe("SchemaField", () => {
  it("renders a textarea for a text field and reports edits", async () => {
    const user = userEvent.setup();
    const { onChange } = renderField(
      { key: "bio", label: "Biography", type: "text" },
      "",
    );

    const control = screen.getByLabelText("Biography");
    expect(control.tagName).toBe("TEXTAREA");
    await user.type(control, "a");
    expect(onChange).toHaveBeenCalledWith("a");
  });

  it("renders a number input that reports numbers, and null when cleared", () => {
    const { onChange } = renderField(
      { key: "str", label: "STR", type: "number", min: 0, max: 99 },
      40,
    );

    const control = screen.getByLabelText<HTMLInputElement>("STR");
    expect(control.type).toBe("number");
    expect(control.min).toBe("0");
    expect(control.max).toBe("99");

    fireEvent.change(control, { target: { value: "55" } });
    expect(onChange).toHaveBeenLastCalledWith(55);

    fireEvent.change(control, { target: { value: "" } });
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("renders a checkbox for a boolean field", async () => {
    const user = userEvent.setup();
    const { onChange } = renderField(
      { key: "dead", label: "Dead", type: "boolean" },
      false,
    );

    await user.click(screen.getByLabelText("Dead"));
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("renders a closed select for an enum field", async () => {
    const user = userEvent.setup();
    const { onChange } = renderField(
      { key: "size", label: "Size", type: "enum", options: ["Small", "Big"] },
      "",
    );

    const control = screen.getByLabelText("Size");
    expect(control.tagName).toBe("SELECT");
    await user.selectOptions(control, "Big");
    expect(onChange).toHaveBeenCalledWith("Big");
  });

  it("clears an enum to null, the value the server accepts as unset", async () => {
    const user = userEvent.setup();
    const { onChange } = renderField(
      { key: "size", label: "Size", type: "enum", options: ["Small", "Big"] },
      "Big",
    );

    await user.selectOptions(screen.getByLabelText("Size"), "");
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("accepts a fractional number in a native form", () => {
    renderField({ key: "armor", label: "Armor", type: "number" }, 2.5);

    const control = screen.getByLabelText<HTMLInputElement>("Armor");
    // The browser's default step of 1 would flag 2.5 as invalid.
    expect(control.step).toBe("any");
    expect(control.validity.stepMismatch).toBe(false);
  });

  it("renders a plain text input for a string field without options", () => {
    const { container } = renderField(
      { key: "name", label: "Name", type: "string" },
      "",
    );

    expect(screen.getByLabelText<HTMLInputElement>("Name").type).toBe("text");
    expect(container.querySelector("datalist")).toBeNull();
  });

  it("offers a string field's options as datalist suggestions, not a closed set", () => {
    renderField(
      {
        key: "occupation",
        label: "Occupation",
        type: "string",
        options: ["Antiquarian", "Doctor"],
      },
      "",
    );

    const control = screen.getByLabelText<HTMLInputElement>("Occupation");
    expect(control.type).toBe("text");
    const listId = control.getAttribute("list");
    expect(listId).toBe("f-occupation-suggestions");
    const datalist = document.getElementById(listId!);
    expect(datalist?.tagName).toBe("DATALIST");
    expect(
      Array.from(datalist!.querySelectorAll("option")).map((o) => o.value),
    ).toEqual(["Antiquarian", "Doctor"]);
  });

  it("disables the rendered control", () => {
    renderField({ key: "name", label: "Name", type: "string" }, "", true);
    expect(screen.getByLabelText("Name")).toBeDisabled();
  });
});
