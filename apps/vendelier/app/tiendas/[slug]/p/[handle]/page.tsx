import { ProductPage } from "./product-page";

export default async function StoreProductRoute({ params }: { params: Promise<{ slug: string; handle: string }> }) {
  const { slug, handle } = await params;
  return <ProductPage key={`${slug}/${handle}`} slug={slug} handle={handle} />;
}
