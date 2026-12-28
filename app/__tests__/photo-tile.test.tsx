import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import { PhotoTile } from "../src/components/PhotoTile";

describe("PhotoTile (U6)", () => {
  it("empty: one big camera button and a gallery link", async () => {
    const onCamera = jest.fn();
    const onGallery = jest.fn();
    await render(<PhotoTile label="ID front" uri={null} onCamera={onCamera} onGallery={onGallery} />);
    await fireEvent.press(screen.getByRole("button", { name: "Take photo: ID front" }));
    await fireEvent.press(screen.getByText("From gallery"));
    expect(onCamera).toHaveBeenCalled();
    expect(onGallery).toHaveBeenCalled();
  });

  it("a selfie has no gallery choice", async () => {
    await render(<PhotoTile label="Selfie" uri={null} onCamera={jest.fn()} />);
    expect(screen.queryByText("From gallery")).toBeNull();
  });

  it("filled: the gallery can still replace the photo", async () => {
    const onGallery = jest.fn();
    await render(<PhotoTile label="ID front" uri="file:///id.jpg" onCamera={jest.fn()} onGallery={onGallery} />);
    await fireEvent.press(screen.getByText("From gallery"));
    expect(onGallery).toHaveBeenCalled();
  });

  it("filled: the preview, 'Added' and Retake", async () => {
    const onCamera = jest.fn();
    await render(<PhotoTile label="ID front" uri="file:///id.jpg" onCamera={onCamera} previewLabel="Your ID front" />);
    expect(screen.getByLabelText("Your ID front")).toBeTruthy();
    expect(screen.getByText("Added")).toBeTruthy();
    await fireEvent.press(screen.getByText("Retake"));
    expect(onCamera).toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Take photo: ID front" })).toBeNull();
  });
});
