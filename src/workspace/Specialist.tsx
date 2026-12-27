const specialists = {
  coder: { name: 'Coder', path: 'M7 7l-5 5 5 5M17 7l5 5-5 5M14 4l-4 16' },
  computer: { name: 'Computer', path: 'M3 4h18v13H3zM8 21h8M12 17v4' },
  creation: { name: 'Creation', path: 'M10 3Q10 12 2 13Q10 14 10 22Q11 14 19 13Q11 12 10 3ZM19 2v6m-3-3h6' },
  cyber: { name: 'Cyber', path: 'M12 2l9 4v6q0 6-9 10-9-4-9-10V6Z M8 12l3 3 5-6' },
};

export function specialistRole(owner: string) {
  const key = owner.trim().toLowerCase().replace(/^aetheria[ _-]/, '').replace(/ agent$/, '');
  return key === 'coder' || key === 'computer' || key === 'creation' || key === 'cyber' ? key : null;
}

export function Specialist({ role }: { role: keyof typeof specialists }) {
  const { name, path } = specialists[role];
  return <>
    <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round"><path d={path} /></svg>
    <strong>{name}</strong>
  </>;
}
