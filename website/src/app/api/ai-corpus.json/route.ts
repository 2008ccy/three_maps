import { buildAiCorpus } from '@/lib/ai/corpus';

export const revalidate = false;
export const dynamic = 'force-static';

export function GET() {
  return Response.json(buildAiCorpus());
}
