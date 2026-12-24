import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ImageCropper } from "./ImageCropper";
import { CropEncodeError } from "../../lib/cropImageToFile";

// react-easy-crop measures its container to place the crop rectangle, and
// jsdom does no layout — it would never report a cropped area, so Apply could
// never enable. The stub stands in for the drag surface and fires one
// onCropComplete with a known rectangle.
const CROPPED_AREA = { x: 5, y: 10, width: 200, height: 200 };

vi.mock("react-easy-crop", () => ({
  default: ({
    image,
    aspect,
    onCropComplete,
    onMediaLoaded,
  }: {
    image: string;
    aspect?: number;
    onCropComplete: (area: unknown, areaPixels: unknown) => void;
    onMediaLoaded?: (size: {
      naturalWidth: number;
      naturalHeight: number;
    }) => void;
  }) => (
    <>
      <button
        type="button"
        data-testid="crop-surface"
        data-image={image}
        data-aspect={aspect === undefined ? "undefined" : String(aspect)}
        onClick={() => onCropComplete(CROPPED_AREA, CROPPED_AREA)}
      >
        crop surface
      </button>
      <button
        type="button"
        data-testid="media-loaded"
        onClick={() =>
          onMediaLoaded?.({ naturalWidth: 800, naturalHeight: 200 })
        }
      >
        media loaded
      </button>
    </>
  ),
}));

const cropImageToFile = vi.hoisted(() => vi.fn());
vi.mock("../../lib/cropImageToFile", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/cropImageToFile")>()),
  cropImageToFile,
}));

function pngFile(name = "portrait.png", type = "image/png") {
  return new File(["bytes"], name, { type });
}

function setup(overrides: Partial<Parameters<typeof ImageCropper>[0]> = {}) {
  const props = {
    file: pngFile(),
    onCancel: vi.fn(),
    onCropped: vi.fn(),
    onUseOriginal: vi.fn(),
    ...overrides,
  };
  render(<ImageCropper {...props} />);
  return props;
}

/**
 * Drives the stubbed crop surface so a cropped area exists.
 *
 * findBy, not getBy: the cropper is behind React.lazy (see the note on the
 * import in ImageCropper.tsx), so it lands a tick after the modal chrome.
 */
async function selectArea(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByTestId("crop-surface"));
}

// The component builds one Image per file to probe whether this browser can
// decode it. jsdom never fires load or error on its own, so tests capture the
// instances and drive the callback themselves.
const imagesConstructed: HTMLImageElement[] = [];
const RealImage = globalThis.Image;

beforeEach(() => {
  imagesConstructed.length = 0;
  vi.stubGlobal(
    "Image",
    class extends RealImage {
      constructor() {
        super();
        imagesConstructed.push(this);
      }
    },
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("ImageCropper", () => {
  it("names its dialog after the heading", () => {
    setup();

    expect(
      screen.getByRole("dialog", { name: "Crop image" }),
    ).toBeInTheDocument();
  });

  it("renders the picked file from an object URL", async () => {
    const createObjectURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:picked");

    setup();

    expect(createObjectURL).toHaveBeenCalled();
    expect(await screen.findByTestId("crop-surface")).toHaveAttribute(
      "data-image",
      "blob:picked",
    );
  });

  it("revokes the object URL when it unmounts, so cancelling doesn't leak", () => {
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:picked");
    const revokeObjectURL = vi.spyOn(URL, "revokeObjectURL");

    const { unmount } = render(
      <ImageCropper
        file={pngFile()}
        onCancel={vi.fn()}
        onCropped={vi.fn()}
        onUseOriginal={vi.fn()}
      />,
    );
    unmount();

    expect(revokeObjectURL).toHaveBeenCalledWith("blob:picked");
  });

  it("crops and hands back the encoded file", async () => {
    const user = userEvent.setup();
    const cropped = pngFile("cropped.png");
    cropImageToFile.mockResolvedValue(cropped);
    const { onCropped, file } = setup();

    await selectArea(user);
    await user.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() => expect(onCropped).toHaveBeenCalledWith(cropped));
    expect(cropImageToFile).toHaveBeenCalledWith(
      expect.objectContaining({ file, crop: CROPPED_AREA, rotation: 0 }),
    );
  });

  it("drops a crop still encoding when the user cancels with Escape", async () => {
    const user = userEvent.setup();
    let finish: (file: File) => void = () => {};
    cropImageToFile.mockReturnValue(
      new Promise<File>((resolve) => {
        finish = resolve;
      }),
    );
    const { onCropped, onCancel } = setup();

    await selectArea(user);
    await user.click(screen.getByRole("button", { name: "Apply" }));
    // Escape stays live while the buttons are disabled for "Cropping…".
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(onCancel).toHaveBeenCalledTimes(1);

    await act(async () => {
      finish(pngFile("late.png"));
    });

    // The encode finishing after the cancel must not reach the upload.
    expect(onCropped).not.toHaveBeenCalled();
  });

  it("keeps Apply disabled until an area has been selected", async () => {
    const user = userEvent.setup();
    setup();

    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();

    await selectArea(user);

    expect(screen.getByRole("button", { name: "Apply" })).toBeEnabled();
  });

  it("uploads the untouched file from Use original", async () => {
    const user = userEvent.setup();
    const { onUseOriginal, file } = setup();

    await user.click(screen.getByRole("button", { name: "Use original" }));

    expect(onUseOriginal).toHaveBeenCalledWith(file);
    expect(cropImageToFile).not.toHaveBeenCalled();
  });

  it("cancels without cropping anything", async () => {
    const user = userEvent.setup();
    const { onCancel, onCropped } = setup();

    await user.click(screen.getByRole("button", { name: "Cancel" }));

    expect(onCancel).toHaveBeenCalled();
    expect(onCropped).not.toHaveBeenCalled();
  });

  it("surfaces a typed encode failure instead of failing silently", async () => {
    const user = userEvent.setup();
    cropImageToFile.mockRejectedValue(
      new CropEncodeError("The cropped image is still larger than 5MB."),
    );
    const { onCropped } = setup();

    await selectArea(user);
    await user.click(screen.getByRole("button", { name: "Apply" }));

    expect(
      await screen.findByText("The cropped image is still larger than 5MB."),
    ).toBeInTheDocument();
    expect(onCropped).not.toHaveBeenCalled();
  });

  it("hides the shape picker when there is nothing to choose between", () => {
    setup({ aspect: 1, aspectOptions: [1] });

    expect(screen.queryByLabelText("Shape")).not.toBeInTheDocument();
  });

  it("switches the aspect from the shape picker", async () => {
    const user = userEvent.setup();
    setup({ aspect: 1, aspectOptions: [1, "free"] });

    const picker = screen.getByLabelText("Shape");
    expect(picker).toHaveValue("1");

    await user.selectOptions(picker, "free");

    expect(picker).toHaveValue("free");
  });

  it("crops 'Original' at the picture's own shape, not react-easy-crop's 4:3 default", async () => {
    const user = userEvent.setup();
    setup({ aspect: "free", aspectOptions: [1, "free"] });

    const surface = await screen.findByTestId("crop-surface");
    // Never left undefined, which the library reads as 4:3.
    expect(surface.dataset.aspect).not.toBe("undefined");

    await user.click(screen.getByTestId("media-loaded"));
    expect(surface.dataset.aspect).toBe("4");

    // A quarter turn swaps the picture's sides.
    await user.click(screen.getByRole("button", { name: /rotate/i }));
    expect(surface.dataset.aspect).toBe("0.25");

    expect(
      screen.getByRole("option", { name: "Original" }),
    ).toBeInTheDocument();
  });

  it("passes the accumulated rotation to the encode", async () => {
    const user = userEvent.setup();
    cropImageToFile.mockResolvedValue(pngFile());
    setup();

    await selectArea(user);
    await user.click(screen.getByRole("button", { name: "Rotate 90°" }));
    await user.click(screen.getByRole("button", { name: "Rotate 90°" }));
    await user.click(screen.getByRole("button", { name: "Apply" }));

    await waitFor(() =>
      expect(cropImageToFile).toHaveBeenCalledWith(
        expect.objectContaining({ rotation: 180 }),
      ),
    );
  });

  it("warns that cropping a GIF drops its animation", () => {
    setup({ file: pngFile("banner.gif", "image/gif") });

    expect(
      screen.getByText(/Cropping a GIF saves a still image/),
    ).toBeInTheDocument();
  });

  it("shows no GIF warning for a format that survives the round trip", () => {
    setup();

    expect(
      screen.queryByText(/Cropping a GIF saves a still image/),
    ).not.toBeInTheDocument();
  });

  // react-easy-crop reports nothing when the image fails to load, which used
  // to leave a blank stage and a permanently disabled Apply with no reason
  // given. jsdom never loads an image at all, so the probe is driven directly.
  it("explains itself when the browser can't decode the picked file", async () => {
    setup();

    // The decode probe is the only Image the component constructs on mount.
    const images = imagesConstructed.splice(0);
    expect(images).toHaveLength(1);
    act(() => images[0].onerror?.(new Event("error")));

    expect(
      await screen.findByText(
        "This browser couldn't read that image, so it can't be cropped.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
    // Still uploadable untouched — the server has the final say on format.
    expect(screen.getByRole("button", { name: "Use original" })).toBeEnabled();
  });

  it("disables every action while the caller's upload is in flight", () => {
    setup({ busy: true });

    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Use original" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Apply" })).toBeDisabled();
  });
});
