import { searchEndpoint } from '@/lib/search-endpoint';

export const revalidate = false;
export const dynamic = 'force-static';

export const { staticGET: GET } = searchEndpoint;
