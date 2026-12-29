import { Header } from '@/components/Header';
import { StudioWorkspace } from '@/components/posts/StudioWorkspace';

export default async function StudioPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string | string[] }>;
}) {
  const { id } = await searchParams;
  return (
    <div className="min-h-screen flex flex-col bg-background text-slate-100">
      <Header />
      <main className="flex-1 site-shell w-full mx-auto min-w-0 px-3 sm:px-6 lg:px-8 py-5 sm:py-7">
        <StudioWorkspace id={id === undefined ? null : typeof id === 'string' ? id : ''} />
      </main>
    </div>
  );
}
