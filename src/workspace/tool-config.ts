export const workspaceTools = [
  ['internet_search', 'Web search'], ['coding_assistant', 'Cloud coding'], ['enable_browser', 'Cloud browser'],
  ['enable_github', 'GitHub'], ['enable_google_email', 'Gmail'], ['enable_google_drive', 'Google Drive'],
  ['enable_google_sheets', 'Google Sheets'], ['enable_supabase', 'Supabase'], ['enable_vercel', 'Vercel'],
  ['enable_composio_whatsapp', 'WhatsApp'], ['enable_composio_facebook', 'Facebook'],
  ['enable_composio_instagram', 'Instagram'], ['enable_composio_youtube', 'YouTube'],
] as const;

export type ToolKey = typeof workspaceTools[number][0];
export type ToolSettings = Partial<Record<ToolKey, boolean>>;
