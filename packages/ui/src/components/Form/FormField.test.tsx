import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { Combobox } from "../Combobox/Combobox";
import { Input } from "../Input/Input";
import { FormField } from "./FormField";

describe("FormField", () => {
  it("appends the error to a field that already describes itself with a hint", () => {
    render(
      <FormField label="Name" htmlFor="name" error="Required">
        <Input id="name" aria-describedby="name-hint" />
      </FormField>,
    );

    expect(screen.getByLabelText("Name")).toHaveAttribute(
      "aria-describedby",
      "name-hint name-error",
    );
  });

  it("draws a field it marks invalid as invalid, not just announces it", () => {
    render(
      <FormField label="Name" htmlFor="name" error="Required">
        <Input id="name" />
      </FormField>,
    );

    const field = screen.getByLabelText("Name");
    expect(field).toHaveAttribute("aria-invalid", "true");
    expect(field.className).toMatch(/invalid/);
  });

  it("wires a Combobox to its error message", () => {
    render(
      <FormField label="Entity" htmlFor="entity" error="Pick one">
        <Combobox id="entity" value="" onChange={() => {}} options={[]} />
      </FormField>,
    );

    const field = screen.getByRole("combobox");
    expect(field).toHaveAttribute("aria-describedby", "entity-error");
    expect(field).toHaveAttribute("aria-invalid", "true");
  });

  it("associates the label with its input via htmlFor/id", () => {
    render(
      <FormField label="Email" htmlFor="email">
        <input id="email" />
      </FormField>,
    );

    expect(screen.getByLabelText("Email")).toBeInTheDocument();
  });

  it("renders the error message with role alert when present", () => {
    render(
      <FormField label="Email" htmlFor="email" error="Invalid email">
        <input id="email" />
      </FormField>,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Invalid email");
  });

  it("omits the alert when there is no error", () => {
    render(
      <FormField label="Email" htmlFor="email">
        <input id="email" />
      </FormField>,
    );

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});
