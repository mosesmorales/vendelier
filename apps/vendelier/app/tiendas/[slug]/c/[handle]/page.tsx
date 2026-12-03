import { CollectionPage } from "./collection-page";

export default async function StoreCollectionRoute({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; handle: string }>;
  searchParams: Promise<{ page?: string | string[] }>;
}) {
  const [{ slug, handle }, { page }] = await Promise.all([params, searchParams]);
  const requested = Number(Array.isArray(page) ? page[0] : page);
  const current = Number.isInteger(requested) && requested >= 1 ? requested : 1;
  return <CollectionPage key={`${slug}/${handle}/${current}`} slug={slug} handle={handle} page={current} />;
}
