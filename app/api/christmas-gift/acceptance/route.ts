import { noStoreJson } from '@/lib/http-response'

// Older clients can finish regular checkout during the changeover.
export async function GET() { return noStoreJson({ available:false }) }
