import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { FilePickerButton } from "./FilePickerButton";

function pngFile(name = "map.png") {
  return new File(["x"], name, { type: "image/png" });
}

describe("FilePickerButton", () => {
  it("renders its label as a button", () => {
    render(
      <FilePickerButton onFileSelected={() => {}}>
        Upload map image
      </FilePickerButton>,
    );

    expect(
      screen.getByRole("button", { name: "Upload map image" }),
    ).toBeInTheDocument();
  });

  it("reports the chosen file", async () => {
    const user = userEvent.setup();
    const onFileSelected = vi.fn();
    const { container } = render(
      <FilePickerButton onFileSelected={onFileSelected}>
        Upload
      </FilePickerButton>,
    );

    const input = container.querySelector("input[type=file]")!;
    await user.upload(input as HTMLInputElement, pngFile());

    expect(onFileSelected).toHaveBeenCalledTimes(1);
    expect(onFileSelected.mock.calls[0][0].name).toBe("map.png");
  });

  // Re-picking a file the user just fixed on disk has to fire again; it
  // wouldn't if the input kept its previous value.
  it("clears the input so the same file can be picked twice", async () => {
    const user = userEvent.setup();
    const onFileSelected = vi.fn();
    const { container } = render(
      <FilePickerButton onFileSelected={onFileSelected}>
        Upload
      </FilePickerButton>,
    );

    const input = container.querySelector(
      "input[type=file]",
    ) as HTMLInputElement;
    await user.upload(input, pngFile());
    await user.upload(input, pngFile());

    expect(onFileSelected).toHaveBeenCalledTimes(2);
    expect(input.value).toBe("");
  });

  it("passes accept through to the input", () => {
    const { container } = render(
      <FilePickerButton onFileSelected={() => {}} accept="application/json">
        Import
      </FilePickerButton>,
    );

    expect(container.querySelector("input[type=file]")).toHaveAttribute(
      "accept",
      "application/json",
    );
  });

  it("opens the picker when the button is clicked", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <FilePickerButton onFileSelected={() => {}}>Upload</FilePickerButton>,
    );
    const input = container.querySelector(
      "input[type=file]",
    ) as HTMLInputElement;
    const click = vi.spyOn(input, "click");

    await user.click(screen.getByRole("button", { name: "Upload" }));

    expect(click).toHaveBeenCalledTimes(1);
  });
});
