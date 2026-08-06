// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnnotationsList } from "./AnnotationsList";
import type { SessionAnnotation } from "./readerReducer";

afterEach(cleanup);

const annotations: readonly SessionAnnotation[] = [
  {
    id: "a1",
    cfi: "epubcfi(/6/4!/4/2,/1:0,/1:5)",
    color: "#ffd54f",
    text: "first",
  },
  {
    id: "a2",
    cfi: "epubcfi(/6/4!/4/4,/1:0,/1:5)",
    color: "#a5d6a7",
    text: "second",
  },
];

describe("AnnotationsList", () => {
  it("shows a minimal empty state with no highlights", () => {
    render(<AnnotationsList annotations={[]} onRemove={vi.fn()} />);
    expect(screen.getByText("No highlights yet.")).toBeTruthy();
  });

  it("lists every session highlight by its selected text", () => {
    render(<AnnotationsList annotations={annotations} onRemove={vi.fn()} />);
    expect(screen.getByText("first")).toBeTruthy();
    expect(screen.getByText("second")).toBeTruthy();
  });

  it("calls onRemove with the annotation id, not the whole object", () => {
    const onRemove = vi.fn();
    render(<AnnotationsList annotations={annotations} onRemove={onRemove} />);
    fireEvent.click(screen.getByLabelText("Remove highlight: second"));
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onRemove).toHaveBeenCalledWith("a2");
  });
});
