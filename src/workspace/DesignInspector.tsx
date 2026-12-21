import { useState } from 'react';
import { DesignIcon } from './DesignTools';

type Field = [label: string, property: string, kind: 'color' | 'px' | 'opacity' | string[]];
const icons = ['palette', 'type', 'box', 'border'] as const;
const groups: [string, Field[]][] = [
  ['Appearance', [
    ['Text color', 'color', 'color'], ['Background', 'background-color', 'color'],
    ['Radius', 'border-radius', 'px'], ['Opacity', 'opacity', 'opacity'],
  ]],
  ['Typography', [
    ['Font size', 'font-size', 'px'], ['Weight', 'font-weight', ['100','200','300','400','500','600','700','800','900']],
    ['Line height', 'line-height', 'px'], ['Tracking', 'letter-spacing', 'px'],
    ['Alignment', 'text-align', ['start', 'left', 'center', 'right', 'justify', 'end']],
  ]],
  ['Layout', [
    ['Display', 'display', ['block', 'inline', 'inline-block', 'flex', 'inline-flex', 'grid', 'none']],
    ['Direction', 'flex-direction', ['row', 'column', 'row-reverse', 'column-reverse']],
    ['Width', 'width', 'px'], ['Height', 'height', 'px'], ['Padding', 'padding', 'px'],
    ['Margin', 'margin', 'px'], ['Gap', 'gap', 'px'], ['Overflow', 'overflow', ['visible', 'hidden', 'scroll', 'auto', 'clip']],
  ]],
  ['Border', [
    ['Thickness', 'border-width', 'px'], ['Line', 'border-style', ['none', 'solid', 'dashed', 'dotted', 'double']],
    ['Border color', 'border-color', 'color'],
  ]],
];

export const properties = groups.flatMap(([, fields]) => fields.map(([, key]) => key));

function hex(value: string) {
  const rgb = value.match(/^rgba?\((\d+), (\d+), (\d+)/);
  if (!rgb && CSS.supports('color', value)) {
    const context = document.createElement('canvas').getContext('2d');
    if (context) {
      context.fillStyle = value;
      context.fillRect(0, 0, 1, 1);
      const pixel = context.getImageData(0, 0, 1, 1).data;
      return '#' + Array.from(pixel.slice(0, 3), byte => byte.toString(16).padStart(2, '0')).join('');
    }
  }
  return rgb ? '#' + rgb.slice(1).map(part => Number(part).toString(16).padStart(2, '0')).join('') : '#000000';
}

function ColorText({ label, value, change }: { label: string; value: string; change: (color: string) => void }) {
  const [typing, setTyping] = useState<string>();
  return <input aria-label={label + ' hex'} value={typing ?? value} maxLength={7}
    onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
    onBlur={() => setTyping(undefined)}
    onChange={event => {
      setTyping(event.target.value);
      const color = event.target.value.trim();
      if (/^#?[\da-f]{6}$/i.test(color)) change('#' + color.replace('#', ''));
      else if (color.toLowerCase() === 'none') change('transparent');
    }} />;
}

interface Props {
  styles: Record<string, string>;
  text?: string;
  onText: (value: string) => void;
  onStyle: (key: string, value: string) => void;
}

export function DesignInspector({ styles, text, onText, onStyle }: Props) {
  return <>
    {text !== undefined && <label>Text content<textarea rows={2} value={text} onChange={e => onText(e.target.value)} /></label>}
    {groups.map(([name, fields], i) => <details key={name} open={i < 2}>
      <summary><DesignIcon name={icons[i]} />{name}<DesignIcon name="chevron" /></summary>
      <div className="design-fields">{fields.map(([label, key, kind]) => {
        const value = styles[key] ?? '';
        const change = (next: string) => onStyle(key, next);
        if (Array.isArray(kind)) return <label key={key}>{label}
          <select value={value} onChange={e => change(e.target.value)}>
            {!kind.includes(value) && <option>{value}</option>}
            {kind.map(option => <option key={option}>{option}</option>)}
          </select>
        </label>;
        if (kind === 'color') {
          const color = hex(value);
          return <div className="design-paint" key={key}>{label}
            <div>
              <input type="color" aria-label={label} value={color} onChange={e => change(e.target.value)} />
              <ColorText label={label} change={change} value={value === 'rgba(0, 0, 0, 0)' ? 'None' : color.toUpperCase()} />
            </div>
          </div>;
        }
        const px = kind === 'px';
        return <label key={key}>{label}{px && ' (px)'}
          <input type="number" min={['margin','letter-spacing'].includes(key) ? undefined : 0}
            onBlur={event => {
              const input = event.currentTarget;
              if (!input.validity.valid || !input.value) input.value = input.defaultValue;
            }}
            max={px ? undefined : 1} step={px ? 1 : 0.05} placeholder={value}
            defaultValue={/^-?[.\d]+(px)?$/.test(value) ? parseFloat(value) : ''}
            onChange={e => {
              if (Number.isFinite(e.target.valueAsNumber) && !e.target.validity.rangeUnderflow && !e.target.validity.rangeOverflow)
                change(e.target.value + (px ? 'px' : ''));
            }} />
        </label>;
      })}</div>
    </details>)}
  </>;
}
