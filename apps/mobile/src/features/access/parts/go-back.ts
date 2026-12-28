import { useRouter, type Href } from "expo-router";

/** Back, or to `fallback` when this screen has nothing behind it (opened by a replace). */
export function useGoBack(fallback: Href): () => void {
  const router = useRouter();
  return () => (router.canGoBack() ? router.back() : router.replace(fallback));
}
