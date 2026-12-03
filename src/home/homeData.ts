import academicCover from './assets/academic.jpg';
import modernCover from './assets/aetheria_modern.jpg';
import corporateCover from './assets/corporate_gradient.jpg';
import portfolioCover from './assets/creative_portfolio.jpg';
import executiveCover from './assets/executive.jpg';
import minimalCover from './assets/minimal_zen.jpg';
import pitchCover from './assets/startup_pitch.jpg';
import techCover from './assets/tech_dark.jpg';
import ventureCover from './assets/venture_blueprint.jpg';

export const presentationTemplates = [
  { id: 'venture_blueprint', name: 'Venture Blueprint', description: 'Premium pitch and business deck with bold left-rail titles, editorial image zones, and investor-grade evidence layouts.', cover: ventureCover },
  { id: 'aetheria_modern', name: 'Aetheria Modern', description: 'Clean editorial deck for AI strategy and product narratives.', cover: modernCover },
  { id: 'executive', name: 'Executive Boardroom', description: 'Refined boardroom aesthetic with crisp data hierarchy.', cover: executiveCover },
  { id: 'startup_pitch', name: 'Startup Pitch', description: 'High-contrast dark deck with bold metrics for investors.', cover: pitchCover },
  { id: 'academic', name: 'Academic Research', description: 'Formal scholarly layout with readable evidence and citations.', cover: academicCover },
  { id: 'creative_portfolio', name: 'Creative Portfolio', description: 'Bold expressive deck with vibrant gradients and asymmetric layouts.', cover: portfolioCover },
  { id: 'minimal_zen', name: 'Minimal Zen', description: 'Ultra-clean whitespace design with restrained single-accent palette.', cover: minimalCover },
  { id: 'tech_dark', name: 'Tech Neon', description: 'Dark engineering theme with electric neon accents and sharp edges.', cover: techCover },
  { id: 'corporate_gradient', name: 'Corporate Horizon', description: 'Professional gradient-rich layout for corporate presentations.', cover: corporateCover },
];
