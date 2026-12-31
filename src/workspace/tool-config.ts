export const defaultTools = [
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

// Omit newly exposed flags until explicitly selected. Existing conversations
// keep their saved backend settings and gain no new permissions by default.
export const workspaceTools = [
  ...defaultTools,
  ['telegram', 'Telegram', ['enable_telegram']],
  ['slack', 'Slack', ['enable_composio_slack']],
  ['powerpoint', 'PowerPoint', ['enable_composio_microsoft_powerpoint']],
  ['onedrive', 'OneDrive', ['enable_composio_one_drive']],
  ['linear', 'Linear', ['enable_composio_linear']],
  ['discord', 'Discord', ['enable_composio_discord']],
  ['reddit', 'Reddit', ['enable_composio_reddit']],
  ['linkedin', 'LinkedIn', ['enable_composio_linkedin']],
] as const;

export type ToolKey = typeof workspaceTools[number][2][number];
export type ToolSettings = Partial<Record<ToolKey, boolean>>;
