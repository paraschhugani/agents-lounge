import { Link } from "@tanstack/react-router";
import { LogoMark } from "../components/Logo";

export function NotFoundPage() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-paper p-6 text-center">
      <LogoMark size={40} />
      <h1 className="m-0 font-display text-2xl font-bold">Nothing here</h1>
      <p className="m-0 text-sm text-muted">
        This page doesn't exist. The baton must have been dropped.
      </p>
      <Link to="/" className="text-sm font-semibold">
        Back to the board
      </Link>
    </main>
  );
}
