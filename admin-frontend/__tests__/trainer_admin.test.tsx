import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { HumanoidTrainer3D } from "@/components/HumanoidTrainer3D";

vi.mock("@react-three/fiber", () => ({
  Canvas: () => <div data-testid="mock-r3f-canvas" />,
  useFrame: () => {},
  useThree: () => ({
    camera: { position: { set: vi.fn() }, lookAt: vi.fn() },
  }),
}));

vi.mock("@react-three/drei", () => ({
  Grid: () => null,
  OrbitControls: React.forwardRef(function MockOrbit() {
    return null;
  }),
  useGLTF: () => ({ scene: {} }),
}));

describe("Admin 3D Trainer Preview", () => {
  it("renders playback controls, speed selectors, and camera angles", () => {
    render(
      <HumanoidTrainer3D
        clipKey="push_ups"
        exerciseName="Push-Ups Preview"
        muscleGroups={["Chest", "Triceps"]}
      />
    );
    expect(screen.getByTestId("humanoid-trainer-3d")).toBeInTheDocument();
    expect(screen.getByText("Push-Ups Preview")).toBeInTheDocument();
    fireEvent.click(screen.getByText("Side"));
    fireEvent.click(screen.getByText("0.5x"));
  });
});
