import type { ApiRequest } from '../../account-api';
import type { WaveOrigin } from '../../workspace/useSurfaceWave';
import { Deployments, type DeploymentProject } from './Deployments';
import { Files } from './Files';
import { Memory } from './Memory';
import { Plugins } from './Plugins';
import './services.css';

export type { DeploymentProject } from './Deployments';
export type AccountServiceSection = 'plugins' | 'files' | 'deployments' | 'memory';

interface AccountServicesProps {
  section: AccountServiceSection;
  request: ApiRequest;
  userId: string;
  onStartCoding?: (project: DeploymentProject, origin?: WaveOrigin) => void;
}

export function AccountServices({ section, request, userId, onStartCoding }: AccountServicesProps) {
  return <div className="account-services" key={`${userId}:${section}`}>
    {section === 'plugins' && <Plugins request={request} />}
    {section === 'files' && <Files request={request} />}
    {section === 'memory' && <Memory request={request} />}
    {section === 'deployments' && <Deployments request={request} onStartCoding={onStartCoding} />}
  </div>;
}
