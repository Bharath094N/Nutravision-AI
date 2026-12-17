import React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { HumanoidTrainer3D } from "@/components/HumanoidTrainer3D";
import { AIFormCoach } from "@/components/AIFormCoach";
import { ThemeProvider, useTheme } from "@/components/ThemeProvider";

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

function ThemeHarness() {
  const { theme, toggleTheme } = useTheme();
  return (
    <button type="button" onClick={toggleTheme}>
      mode:{theme}
    </button>
  );
}

describe("NutriVision 2.0 User Components", () => {
  it("renders HumanoidTrainer3D controls (play/pause, camera views, slow-mo) and respects placeholder state", () => {
    const { rerender } = render(
      <HumanoidTrainer3D
        clipKey="squats"
        exerciseName="Bodyweight Squats"
        muscleGroups={["Quadriceps", "Glutes"]}
      />
    );

    expect(screen.getByTestId("humanoid-trainer-3d")).toBeInTheDocument();
    expect(screen.getByText("Bodyweight Squats")).toBeInTheDocument();
    const pauseBtn = screen.getByRole("button", { name: "Pause animation" });
    fireEvent.click(pauseBtn);
    expect(screen.getByRole("button", { name: "Play animation" })).toBeInTheDocument();

    fireEvent.click(screen.getByText("0.25x Slow"));
    fireEvent.click(screen.getByText("Side"));
    fireEvent.click(screen.getByText("Front"));
    expect(screen.getByText("Quadriceps")).toBeInTheDocument();

    // Explicitly renders labeled placeholder state when marked placeholder in DB
    rerender(
      <HumanoidTrainer3D
        clipKey="custom"
        exerciseName="Custom Unfinished Lift"
        animation={{ status: "placeholder" }}
      />
    );
    expect(screen.getByTestId("trainer-3d-placeholder")).toBeInTheDocument();
  });

  it("enforces camera consent checkbox and clinical disclaimer in AIFormCoach", () => {
    render(<AIFormCoach exerciseKey="squats" exerciseName="Bodyweight Squats" />);

    expect(screen.getByText(/Privacy & Limitations Notice/i)).toBeInTheDocument();
    const startBtn = screen.getByRole("button", { name: /Enable Camera Form Coach/i });
    expect(startBtn).toBeDisabled();

    const checkbox = screen.getByRole("checkbox");
    fireEvent.click(checkbox);
    expect(startBtn).not.toBeDisabled();
  });

  it("toggles ThemeProvider between light and dark modes", () => {
    render(
      <ThemeProvider>
        <ThemeHarness />
      </ThemeProvider>
    );
    const btn = screen.getByRole("button");
    expect(btn).toHaveTextContent("mode:light");
    fireEvent.click(btn);
    expect(btn).toHaveTextContent("mode:dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });
});
