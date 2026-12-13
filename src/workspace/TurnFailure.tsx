import type { ReactNode } from 'react';
import './turn-failure.css';

export function TurnFailure({ message, children, className }: {
  message: string;
  children?: ReactNode;
  className: 'conversation-error' | 'history-error';
}) {
  if (!children && message !== 'Something went wrong.') {
    return <p className={className} role="status">{message}</p>;
  }
  return (
    <div className="turn-failure" role="alert">
      <span className={className}>{message}</span>
      {children}
    </div>
  );
}
