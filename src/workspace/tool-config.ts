export const workspaceTools = [
  ['search', 'Web search', ['internet_search']],
  ['code', 'Cloud coding', ['coding_assistant']],
  ['browser', 'Cloud browser', ['enable_browser']],
  ['github', 'GitHub', ['enable_github']],
  ['google', 'Google', ['enable_google_email', 'enable_google_drive', 'enable_google_sheets']],
  ['supabase', 'Supabase', ['enable_supabase']],
  ['vercel', 'Vercel', ['enable_vercel']],
  ['whatsapp', 'WhatsApp', ['enable_composio_whatsapp']],
  ['facebook', 'Facebook', ['enable_composio_facebook']],
  ['instagram', 'Instagram', ['enable_composio_instagram']],
  ['youtube', 'YouTube', ['enable_composio_youtube']],
] as const;

export type ToolKey = typeof workspaceTools[number][2][number];
export type ToolSettings = Partial<Record<ToolKey, boolean>>;
