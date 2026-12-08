import { render, screen } from "@testing-library/react";
import { Users } from "lucide-react";
import { describe, expect, it } from "vitest";

import { StatCard } from "@/components/shared/stat-card";

describe("StatCard", () => {
  it("renders a dash, not a number, when there is no data", () => {
    render(<StatCard label="Total leads" icon={Users} value={null} />);
    expect(screen.getByLabelText("Total leads: no data yet")).toHaveTextContent("No data");
  });

  it("renders a real value", () => {
    render(<StatCard label="Total leads" icon={Users} value={42} />);
    expect(screen.getByText("42")).toBeInTheDocument();
  });
});
