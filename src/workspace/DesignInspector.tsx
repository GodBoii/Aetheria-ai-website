type Field = [label: string, property: string, kind: 'color' | 'px' | 'opacity' | string[]];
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

function hex(value: string) {
  const rgb = value.match(/^rgba?\((\d+), (\d+), (\d+)/);
  return rgb ? '#' + rgb.slice(1).map(part => Number(part).toString(16).padStart(2, '0')).join('') : '#000000';
}

interface Props {
  element: HTMLElement;
  text?: string;
  onText: (value: string) => void;
  onStyle: (key: string, value: string) => void;
}

export function DesignInspector({ element, text, onText, onStyle }: Props) {
  const computed = element.ownerDocument.defaultView?.getComputedStyle(element);
  return <>
    {text !== undefined && <label>Text content<textarea rows={2} value={text} onChange={e => onText(e.target.value)} /></label>}
    {groups.map(([name, fields], i) => <details key={name} open={i < 2}>
      <summary>{name}</summary>
      <div className="design-fields">{fields.map(([label, key, kind]) => {
        const value = computed?.getPropertyValue(key) ?? '';
        const change = (next: string) => onStyle(key, next);
        if (Array.isArray(kind)) return <label key={key}>{label}
          <select value={value} onChange={e => change(e.target.value)}>
            {!kind.includes(value) && <option>{value}</option>}
            {kind.map(option => <option key={option}>{option}</option>)}
          </select>
        </label>;
        if (kind === 'color') return <label key={key}>{label}
          <input type="color" value={hex(value)} onChange={e => change(e.target.value)} />
        </label>;
        const px = kind === 'px';
        return <label key={key}>{label}{px && ' (px)'}
          <input type="number" min={['margin','letter-spacing'].includes(key) ? undefined : 0}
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
