import { clamp } from './video-timeline.mjs';

export function motionSelection() {
    return { targets: [{x:50, y:50}], active: 0, placed: false, box: false };
}

export function targetFields({ options, command, root, control, heading, asset, clip, hint }) {
    heading.textContent = 'Follow a subject';
    if (asset.still) { hint('Select a moving clip first.'); return; }
    const motion = options.motion;
    const modes = document.createElement('div');
    modes.className = 've-choice';
    for (const [i, label] of ['Point','Object'].entries()) {
        const button = command(i ? 'boxMode' : 'pointMode', label);
        button.setAttribute('aria-pressed', String(motion.box === !!i));
        modes.append(button);
    }
    root.append(modes);
    hint(motion.box ? 'Drag a tight box around each moving subject. Keep background details outside.'
        : 'Click a distinct detail for each point. Drag an existing marker to reposition it.');
    const list = document.createElement('div');
    list.className = 've-target-list';
    motion.targets.forEach((target,i) => {
        const btn = command('target:' + i, (target.w ? 'Object ' : 'Point ') + (i+1));
        btn.setAttribute('aria-pressed',String(i === motion.active));
        list.append(btn);
    });
    list.append(command('newTarget', motion.box ? '+ Object' : '+ Point'));
    root.append(list);
    const target = motion.targets[motion.active];
    control('Horizontal %', target, 'x', (target.w || 0)/2, 100-(target.w || 0)/2, .1);
    control('Vertical %', target, 'y', (target.h || 0)/2, 100-(target.h || 0)/2, .1);
    command('follow', 'Track ' + motion.targets.length + (motion.targets.length === 1 ? ' target' : ' targets'));
    command('removeTarget', motion.targets.length > 1 ? 'Remove selected' : 'Reset marker');
    clip.titles.forEach((title,i) => {
        if (title.path) command('untrack:' + i, 'Detach · ' + title.text.slice(0,20));
    });
}

function geometry(canvas) {
    const rect = canvas.getBoundingClientRect();
    const scale = Math.min(rect.width/canvas.width, rect.height/canvas.height);
    const width = canvas.width*scale, height = canvas.height*scale;
    return { width, height, left: (rect.width-width)/2, top: (rect.height-height)/2, rect };
}

export function markTargets(canvas, motion, visible) {
    const host = canvas.parentElement.querySelector('.ve-markers');
    host.hidden = !visible;
    if (!visible) return;
    const { left, top, width, height } = geometry(canvas);
    while (host.children.length > motion.targets.length) host.lastChild.remove();
    motion.targets.forEach((p,i) => {
        if (!host.children[i]) host.append(document.createElement('span'));
        const el = host.children[i];
        el.textContent = i+1;
        el.className = (p.w ? 've-box' : 've-pin') + (motion.active === i ? ' selected' : '');
        Object.assign(el.style, { left: left+width*p.x/100+'px', top: top+height*p.y/100+'px',
            width: p.w ? width*p.w/100+'px' : '', height: p.h ? height*p.h/100+'px' : '' });
    });
}

// The loupe samples the actual rendered frame. Only its curved shoulder displaces detail.
export function refract(source, dest) {
    const n = source.width;
    for (let j = 0; j < n; j++) {
        for (let i = 0; i < n; i++) {
            const x = i-n/2, y = j-n/2, r = Math.hypot(x,y)*2/n;
            if (r >= 1) continue;
            const edge = Math.max(0,(r-.7)/.3)**2;
            const index = (j*n+i)*4;
            for (let c = 0; c < 3; c++) {
                const bend = 1-edge*(.13+.018*c);
                const sample = Math.round(n/2+y*bend)*n+Math.round(n/2+x*bend);
                dest.data[index+c] = source.data[sample*4+c] + edge*(22-34*y/n);
            }
            dest.data[index+3] = 255;
        }
    }
}

export function mountTargets(canvas, getMotion, refresh, signal) {
    const stage = canvas.parentElement;
    const lens = document.createElement('canvas');
    lens.className = 've-lens';
    lens.hidden = true;
    lens.width = lens.height = 112;
    stage.append(lens);
    const ctx = lens.getContext('2d', { willReadFrequently: true });
    let gesture, raf;
    function coords(e) {
        const { rect,left,top,width,height } = geometry(canvas);
        const px = e.clientX-rect.left, py = e.clientY-rect.top;
        return { px,py,width,height,x: (px-left)*100/width, y: (py-top)*100/height };
    }
    function move(e) {
        if (stage.querySelector('.ve-markers').hidden) { lens.hidden = true; return; }
        const m = getMotion();
        const p = coords(e);
        if (gesture && e.pointerId === gesture.id) {
            const { start, box, old } = gesture;
            const x = clamp(p.x,0,100), y = clamp(p.y,0,100);
            if (box) {
                m.targets[m.active] = { x: (start.x+x)/2, y: (start.y+y)/2, w: Math.abs(start.x-x), h: Math.abs(start.y-y) };
            } else {
                const w = (old.w||0)/2, h = (old.h||0)/2;
                m.targets[m.active] = { ...old, x: clamp(old.x+x-start.x,w,100-w), y: clamp(old.y+y-start.y,h,100-h) };
            }
            markTargets(canvas,m,true);
        }
        cancelAnimationFrame(raf);
        if (p.x<0 || p.x>100 || p.y<0 || p.y>100 || !ctx || matchMedia('(forced-colors: active)').matches) {
            lens.hidden = true;
            return;
        }
        raf = requestAnimationFrame(() => {
            const size = 46*canvas.width/p.width;
            ctx.fillStyle = '#14171a';
            ctx.fillRect(0,0,112,112);
            ctx.drawImage(canvas, p.x*canvas.width/100-size/2, p.y*canvas.height/100-size/2, size,size,0,0,112,112);
            const dest = ctx.createImageData(112,112);
            refract(ctx.getImageData(0,0,112,112),dest);
            ctx.putImageData(dest,0,0);
            ctx.strokeStyle = '#fff';
            ctx.strokeRect(53,53,6,6);
            lens.style.left = clamp(p.px + (p.px > 145 ? -130 : 20), 0, canvas.clientWidth-112)+'px';
            lens.style.top = clamp(p.py-56,0,canvas.clientHeight-112)+'px';
            lens.hidden = false;
        });
    }
    function hide() { cancelAnimationFrame(raf); lens.hidden = true; }
    canvas.addEventListener('pointermove',move,{signal});
    canvas.addEventListener('pointerleave',hide,{signal});
    signal.addEventListener('abort',hide,{once:true});
    canvas.addEventListener('lostpointercapture', () => {
        if (!gesture) return;
        const m = getMotion();
        const p = m.targets[m.active];
        if (gesture.box && (p.w < 2 || p.h < 2)) m.targets[m.active] = gesture.startPoint;
        gesture = null;
        hide();
        refresh();
    }, {signal});
    return e => {
        const m = getMotion();
        const p = coords(e);
        if (gesture || p.x<0 || p.x>100 || p.y<0 || p.y>100) return;
        const index = m.targets.findLastIndex(t => Math.hypot((t.x-p.x)*p.width/100,(t.y-p.y)*p.height/100)<13);
        const startPoint = { x:p.x,y:p.y };
        if (index >= 0 && m.placed) m.active = index;
        else if (!m.placed) m.targets[0] = startPoint;
        else m.active = m.targets.push(startPoint)-1;
        gesture = { start:p, id:e.pointerId, box:m.box && (index<0 || !m.placed), old:m.targets[m.active], startPoint };
        m.placed = true;
        canvas.setPointerCapture(e.pointerId);
        move(e);
    };
}
