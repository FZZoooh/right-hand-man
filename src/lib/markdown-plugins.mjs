import remarkBreaks from 'remark-breaks';
import remarkCjkFriendly from 'remark-cjk-friendly/parseOnly';
import remarkCjkFriendlyGfmStrikethrough from 'remark-cjk-friendly-gfm-strikethrough/parseOnly';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import { remarkArtifactTags } from './artifact-tags.mjs';

// Order matters: remarkCjkFriendlyGfmStrikethrough overrides GFM's strikethrough tokenizer, so it
// must follow remarkGfm. Both use /parseOnly because react-markdown never serializes back to md.
export const remarkPlugins = [
  remarkGfm,
  remarkCjkFriendly,
  remarkCjkFriendlyGfmStrikethrough,
  remarkMath,
  remarkBreaks,
];

export const artifactRemarkPlugins = [remarkArtifactTags, ...remarkPlugins];
