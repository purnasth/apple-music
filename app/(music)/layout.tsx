import MusicShell from "@/components/MusicShell";

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <>
      <MusicShell />
      {children}
    </>
  );
}
