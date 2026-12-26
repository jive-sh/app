import { Option } from "effect";
import type { Content } from "../theme/content";

/** The app opens no public review: they are website pages (`index.web.tsx`), and the app links to the website. */
export const usePublicReview = (): Option.Option<Content> => Option.none();
