import type { NextConfig } from "next";

// Never build a usable preview with the inherited production Supabase project.
if (process.env.VERCEL_ENV === 'preview' && (
  !process.env.INTERTEX_STAGING_URL ||
  process.env.INTERTEX_STAGING_URL !== process.env.NEXT_PUBLIC_SUPABASE_URL ||
  !process.env.INTERTEX_STAGING_SERVICE_KEY ||
  process.env.INTERTEX_STAGING_SERVICE_KEY !== process.env.SUPABASE_SERVICE_ROLE_KEY
)) throw new Error('Configure an isolated Intertex preview project first.')

const demoPreview = process.env.NEXT_PUBLIC_INTERTEX_ROOT === 'intertex-preview.invalid'
if (demoPreview && (
  process.env.VERCEL_ENV !== 'preview' ||
  process.env.VERCEL_GIT_COMMIT_REF !== 'feature/multi-tenant-intertex' ||
  process.env.INTERTEX_STAGING_URL !== 'https://xfivejkyjyqxsdzaygxt.supabase.co' ||
  !process.env.VERCEL_BRANCH_URL || !process.env.VERCEL_URL ||
  process.env.VERCEL_BRANCH_URL === process.env.VERCEL_URL
)) throw new Error('Invalid demo preview environment')

const nextConfig: NextConfig = {
  env: demoPreview ? {
    NEXT_PUBLIC_DEMO_HOST: process.env.VERCEL_BRANCH_URL!,
    NEXT_PUBLIC_TESTPARTNER_HOST: process.env.VERCEL_URL!,
  } : {
    NEXT_PUBLIC_HOSTED_DEMO: process.env.VERCEL_PROJECT_ID === 'prj_3W89q2ad60H8xdXPbQRji4zJDCK5' &&
      process.env.VERCEL_ENV === 'production' ? 'true' : 'false',
  },
};

export default nextConfig;
