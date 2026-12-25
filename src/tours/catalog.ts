export type Step = { target: string; copy: string };
type Guide = { title: string; version: number; steps: Step[]; destination?: 'tasks' | 'coder' | 'creation' };

export const guides = {
  welcome: {
    title: 'Welcome tour', version: 1, steps: [
      { target: '[data-surface="home"]', copy: 'What would you like to make? Start with a question, a rough idea or a task for Aetheria.' },
      { target: '[data-tour="attach"]', copy: 'Add a document or image here. Try asking for a summary or a comparison.' },
      { target: '.mobile-composer-trigger', copy: 'Open Compose tools to attach a file or bring a previous chat into your next request.' },
      { target: '[data-tour="dock"]', copy: 'Switch workspaces here. Open Coder for a project or Creation to make a video.' },
      { target: '[data-tour="sidebar"]', copy: 'Open the sidebar for Coder, Creation and Tasks. You can replay this tour from Profile.' },
      { target: '[data-tour="tasks"]', copy: 'Need a weekly report? Open Tasks to schedule it once and let Aetheria repeat it.' },
      { target: '[data-tour="profile"]', copy: 'Open Profile to change your preferences or replay a guide under Help & tutorials.' },
    ],
  },
  tasks: {
    title: 'Tasks', version: 1, steps: [
      { target: '[data-tour="new-task"]', copy: 'Give your task instructions and choose when it should run. Try a Monday morning briefing.' },
      { target: '[data-tour="refresh"]', copy: 'Refresh the list to check on your tasks. Open a task to review its details or change its schedule.' },
    ],
  },
  coder: {
    title: 'Coder', version: 1, steps: [
      { target: '[data-tour="project"]', copy: 'Start here to open a project or switch to another one. Select a file to preview its contents.' },
      { target: '[data-tour="modes"]', copy: 'Switch between project files and GitHub to check the source of your changes.' },
    ],
  },
  creation: {
    title: 'Creation', version: 1, steps: [
      { target: '[data-tour="prompt"]', copy: 'Describe the video you want. Include a subject, a duration and where you plan to share it.' },
      { target: '.creation-starters', copy: 'Try a sample prompt for a starting point, then adjust it to fit your story.' },
      { target: '[data-tour="skills"]', copy: 'Explore video skills for specific styles and techniques to use in your next prompt.' },
    ],
  },
  files: {
    title: 'Attachments', version: 1, steps: [
      { target: '.composer-attachment-card', copy: 'Open an attachment to preview it, or remove it before sending. Tell Aetheria what to look for in the file.' },
    ],
  },
  video: {
    title: 'Video editor', version: 1, steps: [
      { target: '.ve-scroll', copy: 'Select a clip on the timeline to edit it. Move the playhead to choose where to split it.' },
      { target: '.ve-panels', copy: 'Choose a tool to adjust the frame, add text or change the audio.' },
      { target: '[data-action="export"]', copy: 'Ready to share? Export your finished video here.' },
    ],
  },
  news: {
    title: 'What’s new', version: 1, destination: 'creation', steps: [
      { target: '[data-tour="creation"], [data-tour="sidebar"]', copy: 'Make a video in Creation, then open the editor to trim clips, add text and export your cut.' },
    ],
  },
} satisfies Record<string, Guide>;

export type Tour = keyof typeof guides;
export type Destination = Exclude<Tour, 'video' | 'files'>;
export const tutorials: Destination[] = ['welcome', 'tasks', 'coder', 'creation', 'news'];
