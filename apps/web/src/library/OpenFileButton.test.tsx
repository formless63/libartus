// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { OpenFileButton } from "./OpenFileButton";

afterEach(cleanup);

function makeFile(name: string): File {
  return new File(["content"], name, { type: "" });
}

describe("OpenFileButton", () => {
  it("calls onOpen with the sniffed MIME for an accepted file", () => {
    const onOpen = vi.fn();
    render(<OpenFileButton onOpen={onOpen} />);

    const input = screen.getByLabelText("Open book…", {
      selector: "input",
    }) as HTMLInputElement;
    fireEvent.change(input, { target: { files: [makeFile("book.epub")] } });

    expect(onOpen).toHaveBeenCalledTimes(1);
    const [file, mime] = onOpen.mock.calls[0] as [File, string];
    expect(file.name).toBe("book.epub");
    expect(mime).toBe("application/epub+zip");
  });

  it("shows an error and does not call onOpen for an unrecognized file", () => {
    const onOpen = vi.fn();
    render(<OpenFileButton onOpen={onOpen} />);

    const input = screen.getByLabelText("Open book…", {
      selector: "input",
    }) as HTMLInputElement;
    fireEvent.change(input, { target: { files: [makeFile("notes.txt")] } });

    expect(onOpen).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("notes.txt");
  });
});
