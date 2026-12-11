import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useElementWidth } from "./useElementWidth";

function Probe() {
  const [ref, width] = useElementWidth<HTMLDivElement>(500);
  return <div ref={ref}>{width}</div>;
}

describe("useElementWidth", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("falls back to the default width without ResizeObserver", () => {
    render(<Probe />);
    expect(screen.getByText("500")).toBeInTheDocument();
  });

  it("follows the element's width, never below 240px, and disconnects on unmount", () => {
    let notify: ResizeObserverCallback = () => undefined;
    const disconnect = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: ResizeObserverCallback) {
          notify = callback;
        }
        observe() {}
        disconnect = disconnect;
      },
    );
    const { unmount } = render(<Probe />);
    const resize = (width: number) =>
      act(() => notify([{ contentRect: { width } } as ResizeObserverEntry], {} as ResizeObserver));
    resize(812.7);
    expect(screen.getByText("812")).toBeInTheDocument();
    resize(100);
    expect(screen.getByText("240")).toBeInTheDocument();
    resize(Number.NaN);
    unmount();
    expect(disconnect).toHaveBeenCalled();
  });
});
