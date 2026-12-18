import { Header } from '@/components/Header';
import { StudioWorkspace } from '@/components/posts/StudioWorkspace';

export default async function StudioPage({
  searchParams,
}: {
  searchParams: Promise<{ id?: string | string[] }>;
}) {
  const { id } = await searchParams;
  return (
    <>
      <Header />
      <main className="mx-auto w-full max-w-[1800px] min-w-0 p-3 sm:p-5">
        <StudioWorkspace id={id === undefined ? null : typeof id === 'string' ? id : ''} />
      </main>
    </>
  );
}
