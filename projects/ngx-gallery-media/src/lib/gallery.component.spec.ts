import {
  ApplicationRef,
  ChangeDetectionStrategy,
  Component,
  provideZonelessChangeDetection,
  signal,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NgmGalleryComponent } from './gallery.component';
import { resolveLabels } from './helpers';
import { NgmGalleryItem, NgmGalleryOptions, NgmUrlResolver } from './models';
import { NgmGalleryPreviewService } from './preview.service';
import { NgmUrlStore } from './url-store';

const PIXEL = 'data:image/gif;base64,R0lGODlhAQABAAAAACw=';
const items = (n: number): NgmGalleryItem[] =>
  Array.from({ length: n }, (_, i) => ({ small: PIXEL, medium: PIXEL, big: PIXEL, label: `Item ${i + 1}` }));

/** The colour as red, green, blue and alpha, as the browser paints it. */
function rgba(color: string): number[] {
  const ctx = document.createElement('canvas').getContext('2d')!;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const [r, g, b, a] = Array.from(ctx.getImageData(0, 0, 1, 1).data);
  return [r, g, b, a / 255];
}

/** WCAG contrast ratio of a text colour on an opaque background. */
function contrast(text: string, background: string): number {
  const back = rgba(background);
  const front = rgba(text);
  const luminance = (c: number[]) =>
    [0.2126, 0.7152, 0.0722].reduce((sum, weight, i) => {
      const v = c[i] / 255;
      return sum + weight * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    }, 0);
  const painted = back.map((v, i) => front[i] * front[3] + v * (1 - front[3]));
  const [low, high] = [luminance(painted), luminance(back)].sort((a, b) => a - b);
  return (high + 0.05) / (low + 0.05);
}

/** Whether a line of the element's text lies under one of the buttons. */
function covered(text: Element, buttons: Iterable<Element>): boolean {
  const range = document.createRange();
  range.selectNodeContents(text);
  const boxes = Array.from(buttons, (b) => b.getBoundingClientRect());
  return Array.from(range.getClientRects()).some((t) =>
    boxes.some((b) => b.left < t.right && b.right > t.left && b.top < t.bottom && b.bottom > t.top),
  );
}

@Component({
  imports: [NgmGalleryComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<ngm-gallery [images]="images()" [options]="options()" [resolver]="resolver()" />`,
})
class HostComponent {
  readonly images = signal<NgmGalleryItem[]>(items(6));
  readonly options = signal<NgmGalleryOptions | NgmGalleryOptions[]>({});
  readonly resolver = signal<NgmUrlResolver | null>(null);
}

describe('NgmGalleryComponent', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;
  const gallery = () => fixture.debugElement.children[0].componentInstance as NgmGalleryComponent;
  const el = () => fixture.nativeElement as HTMLElement;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [HostComponent], providers: [provideZonelessChangeDetection()] });
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
  });

  afterEach(() => document.querySelectorAll('ngm-gallery-preview').forEach((n) => n.remove()));

  it('shows the stage and one thumbnail per item, starting at startIndex', () => {
    host.options.set({ startIndex: 2 });
    fixture.detectChanges();
    expect(el().querySelector('ngm-gallery-image')).not.toBeNull();
    expect(el().querySelectorAll('.thumb').length).toBe(6);
    expect(gallery().index()).toBe(2);
    expect(el().querySelector('.thumb.active')?.getAttribute('aria-label')).toContain('3 of 6');
  });

  it('moves with the public API and stops at the ends unless infinite', () => {
    fixture.detectChanges();
    const g = gallery();
    expect(g.canShowPrev()).toBeFalse();
    expect(g.showNext()).toBeTrue();
    expect(g.index()).toBe(1);
    g.show(5);
    expect(g.canShowNext()).toBeFalse();
    host.options.set({ imageInfinityMove: true });
    fixture.detectChanges();
    expect(g.showNext()).toBeTrue();
    expect(g.index()).toBe(0);
  });

  it('hides the picture that was shown once its change animation ends', () => {
    fixture.detectChanges();
    gallery().showNext();
    fixture.detectChanges();
    const slides = () => Array.from(el().querySelectorAll<HTMLElement>('ngm-gallery-image .slide'));
    const leaving = () => slides().filter((n) => n.classList.contains('leaving'));
    expect(slides()[1].classList).toContain('active');
    expect(leaving().length).toBe(1);
    // The fade really runs on both slides (a keyframe name Angular did not scope would run nothing).
    expect(slides()[0].getAnimations().length).toBe(1);
    expect(slides()[1].getAnimations().length).toBe(1);
    // An animation inside the slide (a spinner) does not end the change.
    slides()[0]
      .querySelector('ngm-media')
      ?.dispatchEvent(new AnimationEvent('animationend', { bubbles: true }));
    fixture.detectChanges();
    expect(leaving().length).toBe(1);
    slides()[0].dispatchEvent(new AnimationEvent('animationend', { bubbles: true }));
    fixture.detectChanges();
    expect(leaving().length).toBe(0);
    expect(getComputedStyle(slides()[0]).visibility).toBe('hidden');
    expect(getComputedStyle(slides()[1]).visibility).toBe('visible');
  });

  it('shows only the new picture at once with reduced motion (no picture left behind a narrower one)', () => {
    spyOn(window, 'matchMedia').and.returnValue({ matches: true } as MediaQueryList);
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    fixture.detectChanges();
    gallery().showNext();
    fixture.detectChanges();
    gallery().showNext();
    fixture.detectChanges();
    const slides = Array.from(el().querySelectorAll<HTMLElement>('ngm-gallery-image .slide'));
    expect(el().querySelectorAll('ngm-gallery-image .slide.leaving').length).toBe(0);
    expect(slides.map((n) => getComputedStyle(n).visibility)).toEqual([
      'hidden',
      'hidden',
      'visible',
      'hidden',
      'hidden',
      'hidden',
    ]);
  });

  it('protects every picture with protectMedia and shows no download in the preview', async () => {
    host.options.set({ protectMedia: true, previewDownload: true });
    fixture.detectChanges();
    const media = Array.from(el().querySelectorAll('ngm-media'));
    expect(media.length).toBeGreaterThan(1);
    expect(media.every((m) => m.classList.contains('protected'))).toBeTrue();
    gallery().openPreview(0);
    await fixture.whenStable();
    const preview = document.querySelector('ngm-gallery-preview') as HTMLElement;
    expect(preview.querySelector('ngm-media.protected')).not.toBeNull();
    expect(preview.querySelector('[aria-label="Download"]')).toBeNull();
  });

  it('emits change with the item', () => {
    fixture.detectChanges();
    const seen: number[] = [];
    gallery().change.subscribe((c) => seen.push(c.index));
    gallery().show(3);
    expect(seen).toEqual([3]);
  });

  it('hides parts as asked: only thumbnails, only image, auto-hidden thumbnails', () => {
    host.options.set({ image: false });
    fixture.detectChanges();
    expect(el().querySelector('ngm-gallery-image')).toBeNull();
    host.options.set({ thumbnails: false });
    fixture.detectChanges();
    expect(el().querySelector('ngm-gallery-thumbnails')).toBeNull();
    host.options.set({ thumbnailsAutoHide: true });
    host.images.set(items(1));
    fixture.detectChanges();
    expect(el().querySelector('ngm-gallery-thumbnails')).toBeNull();
  });

  it('opens the preview from a thumbnail when there is no stage, and the stage follows it on close', () => {
    host.options.set({ image: false });
    fixture.detectChanges();
    (el().querySelectorAll('.thumb')[4] as HTMLButtonElement).click();
    fixture.detectChanges();
    const preview = el().querySelector('ngm-gallery-preview');
    expect(preview).not.toBeNull();
    expect(preview?.querySelector('.name')?.textContent).toContain('Item 5');
    (preview?.querySelector('button[aria-label="Close"]') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el().querySelector('ngm-gallery-preview')).toBeNull();
    expect(gallery().index()).toBe(4);
  });

  it('calls previewCustom instead of the built-in preview', () => {
    const calls: number[] = [];
    host.options.set({ previewCustom: (i) => calls.push(i) });
    fixture.detectChanges();
    gallery().openPreview(1);
    fixture.detectChanges();
    expect(calls).toEqual([1]);
    expect(el().querySelector('ngm-gallery-preview')).toBeNull();
  });

  it('shows "+N" on the last thumbnail with thumbnailsRemainingCount', () => {
    host.options.set({ image: false, thumbnailsRemainingCount: true, thumbnailsColumns: 4 });
    fixture.detectChanges();
    expect(el().querySelector('.remaining')?.textContent?.trim()).toBe('+2');
    expect(el().querySelector('ngm-gallery-thumbnails .arrow')).toBeNull();
  });

  it('moves the thumbnails by thumbnailsMoveSize columns', () => {
    host.options.set({ thumbnailsColumns: 2, thumbnailsMoveSize: 2 });
    fixture.detectChanges();
    expect(gallery().canMoveThumbnailsLeft()).toBeFalse();
    gallery().moveThumbnailsRight();
    expect(gallery().thumbnailsRef()?.left()).toBe(2);
    gallery().moveThumbnailsRight();
    expect(gallery().thumbnailsRef()?.left()).toBe(4);
    expect(gallery().canMoveThumbnailsRight()).toBeFalse();
  });

  it('asks an async resolver for each URL once', async () => {
    const asked: string[] = [];
    host.resolver.set((item, size) => {
      asked.push(`${item.label}:${size}`);
      return Promise.resolve(PIXEL);
    });
    host.images.set([
      { id: 1, label: 'A' },
      { id: 2, label: 'B' },
    ]);
    host.options.set({ thumbnails: false });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(asked).toContain('A:medium');
    expect(asked.filter((a) => a === 'A:medium').length).toBe(1);
    expect(el().querySelector('ngm-gallery-image img')?.getAttribute('src')).toBe(PIXEL);
  });

  it('plays a video in place instead of opening the preview', () => {
    host.images.set([{ big: 'clip.webm', type: 'video', label: 'Clip' }]);
    fixture.detectChanges();
    const play = el().querySelector('ngm-gallery-image .play') as HTMLButtonElement;
    expect(play).not.toBeNull();
    play.click();
    fixture.detectChanges();
    expect(el().querySelector('ngm-gallery-image video[controls]')).not.toBeNull();
    expect(el().querySelector('ngm-gallery-preview')).toBeNull();
  });

  it('shows no play button over the message of a video that has no URL (the app cannot show its format)', async () => {
    host.images.set([
      { id: 'avi', type: 'video', label: 'Old format' },
      { id: 'mp4', type: 'video', label: 'Clip' },
    ]);
    host.resolver.set((item) => Promise.resolve(item.id === 'avi' ? '' : 'clip.webm'));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const stage = () => el().querySelector('ngm-gallery-image') as HTMLElement;
    expect(stage().querySelector('.play')).toBeNull();
    expect(stage().textContent).toContain(resolveLabels(null).cannotPlay);
    gallery().showNext();
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(stage().querySelector('.play')).not.toBeNull();
  });

  describe('message of a video that cannot be played', () => {
    const stage = () => el().querySelector('ngm-gallery-image') as HTMLElement;
    const message = () => stage().querySelector('.slide.active .state p') as HTMLElement;

    beforeEach(async () => {
      host.images.set([{ id: 'avi', type: 'video', label: 'Old format' }, ...items(1)]);
      host.resolver.set((item) => Promise.resolve(item.id === 'avi' ? '' : PIXEL));
      el().style.width = '309px';
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
    });

    it('is not covered by the arrows on a phone', () => {
      expect(stage().querySelectorAll('.arrow').length).toBe(2);
      expect(covered(message(), stage().querySelectorAll('.arrow'))).toBeFalse();
    });

    // The colours of Bootstrap 5.3, and a page without Bootstrap.
    const themes: [string, string, string][] = [
      ['the light theme', '#f8f9fa', 'rgba(33, 37, 41, 0.75)'],
      ['the dark theme', '#2b3035', 'rgba(222, 226, 230, 0.75)'],
      ['a page without Bootstrap', '', ''],
    ];
    for (const [name, background, text] of themes) {
      it(`is readable in ${name} (contrast 4.5 or more)`, () => {
        el().style.setProperty('--bs-tertiary-bg', background);
        el().style.setProperty('--bs-secondary-color', text);
        const ratio = contrast(getComputedStyle(message()).color, getComputedStyle(stage()).backgroundColor);
        expect(ratio).toBeGreaterThanOrEqual(4.5);
      });
    }
  });

  it('shows a counter, a preview button, bullets and the caption when asked', () => {
    host.images.set([{ ...items(1)[0], description: '<b>Spindle</b>' }, ...items(2)]);
    host.options.set({ imageCounter: true, imagePreviewButton: true, imageBullets: true, imageDescription: true });
    fixture.detectChanges();
    expect(el().querySelector('.counter')?.textContent?.trim()).toBe('1 / 3');
    expect(el().querySelectorAll('ngm-bullets button').length).toBe(3);
    expect(el().querySelector('.description b')?.textContent).toBe('Spindle');
    (el().querySelector('.top .tool') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(el().querySelector('ngm-gallery-preview')).not.toBeNull();
  });

  it('auto plays and pauses while the pointer is over the stage', () => {
    jasmine.clock().install();
    try {
      host.options.set({ imageAutoPlay: true, imageAutoPlayInterval: 1000, imageAutoPlayPauseOnHover: true });
      fixture.detectChanges();
      jasmine.clock().tick(1001);
      expect(gallery().index()).toBe(1);
      el().querySelector('ngm-gallery-image')?.dispatchEvent(new MouseEvent('mouseenter'));
      fixture.detectChanges();
      jasmine.clock().tick(3000);
      expect(gallery().index()).toBe(1);
    } finally {
      jasmine.clock().uninstall();
    }
  });

  it('applies breakpoints when the window is resized', () => {
    host.options.set([{ thumbnailsColumns: 6 }, { breakpoint: 400, thumbnailsColumns: 2 }]);
    fixture.detectChanges();
    const g = gallery();
    g.width.set(1200);
    expect(g.opts().thumbnailsColumns).toBe(6);
    g.width.set(375);
    expect(g.opts().thumbnailsColumns).toBe(2);
  });

  it('loads only the shown item and its neighbours with lazy loading', () => {
    host.options.set({ thumbnails: false, startIndex: 3 });
    fixture.detectChanges();
    const rendered = el().querySelectorAll('ngm-gallery-image .slide ngm-media').length;
    expect(rendered).toBe(3);
    host.options.set({ thumbnails: false, lazyLoading: false });
    fixture.detectChanges();
    expect(el().querySelectorAll('ngm-gallery-image .slide ngm-media').length).toBe(6);
  });

  it('makes thumbnails and the stage links with thumbnailsAsLinks', () => {
    host.images.set(items(3).map((m, i) => ({ ...m, url: `https://example.com/${i}` })));
    host.options.set({ thumbnailsAsLinks: true, linkTarget: '_self' });
    fixture.detectChanges();
    const links = el().querySelectorAll('a.thumb');
    expect(links.length).toBe(3);
    expect(links[1].getAttribute('href')).toBe('https://example.com/1');
    expect(el().querySelector('ngm-gallery-image a.open')?.getAttribute('target')).toBe('_self');
  });
});

describe('NgmGalleryPreviewComponent through the service', () => {
  afterEach(() => document.querySelectorAll('ngm-gallery-preview').forEach((n) => n.remove()));

  it('opens over the page, zooms, rotates, moves by keys and closes on Escape', async () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const service = TestBed.inject(NgmGalleryPreviewService);
    const ref = service.open(items(3), {
      index: 1,
      options: { previewZoom: true, previewRotate: true, previewKeyboardNavigation: true, previewCounter: true },
    });
    const node = document.querySelector('ngm-gallery-preview') as HTMLElement;
    expect(node.getAttribute('role')).toBe('dialog');
    expect(node.querySelector('.counter')?.textContent?.trim()).toBe('2 / 3');
    (node.querySelector('button[aria-label="Zoom in"]') as HTMLButtonElement).click();
    (node.querySelector('button[aria-label="Rotate right"]') as HTMLButtonElement).click();
    TestBed.tick();
    const img = node.querySelector('.frame img') as HTMLImageElement;
    expect(img.style.transform).toContain('scale(1.1)');
    expect(img.style.transform).toContain('rotate(90deg)');
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    TestBed.tick();
    expect(node.querySelector('.counter')?.textContent?.trim()).toBe('3 / 3');
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(await ref.closed).toBe(2);
    expect(document.querySelector('ngm-gallery-preview')).toBeNull();
  });

  it('closes on a click beside the picture and gives focus back', async () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const opener = document.createElement('button');
    document.body.appendChild(opener);
    opener.focus();
    const ref = TestBed.inject(NgmGalleryPreviewService).open(items(2), { options: { previewCloseOnClick: true } });
    await new Promise((r) => setTimeout(r));
    const node = document.querySelector('ngm-gallery-preview') as HTMLElement;
    expect(node.contains(document.activeElement)).toBeTrue();
    expect(document.body.style.overflow).toBe('hidden');
    (node.querySelector('.stage') as HTMLElement).click();
    expect(await ref.closed).toBe(0);
    expect(document.activeElement).toBe(opener);
    expect(document.body.style.overflow).toBe('');
    opener.remove();
  });

  it('shows one message for a video that cannot be played, not covered by the arrows', async () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const ref = TestBed.inject(NgmGalleryPreviewService).open([{ id: 'avi', type: 'video' }, ...items(1)], {
      options: { previewKeyboardNavigation: true },
      resolver: (item) => Promise.resolve(item.id === 'avi' ? '' : PIXEL),
    });
    const node = document.querySelector('ngm-gallery-preview') as HTMLElement;
    node.style.width = '375px';
    await TestBed.inject(ApplicationRef).whenStable();
    const messages = Array.from(node.querySelectorAll('.stage p'));
    expect(messages.map((p) => p.textContent)).toEqual([resolveLabels(null).cannotPlay]);
    expect(node.querySelectorAll('.arrow').length).toBe(2);
    expect(covered(messages[0], node.querySelectorAll('.arrow'))).toBeFalse();
    // The next picture shows without the message.
    node.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    await TestBed.inject(ApplicationRef).whenStable();
    expect(node.querySelector('.stage p')).toBeNull();
    expect(node.querySelector('.frame img')).not.toBeNull();
    ref.close();
    await ref.closed;
  });

  it('downloads through the handler', async () => {
    TestBed.configureTestingModule({ providers: [provideZonelessChangeDetection()] });
    const got: number[] = [];
    const ref = TestBed.inject(NgmGalleryPreviewService).open(items(2), {
      options: { previewDownload: true, downloadHandler: (_item, i) => void got.push(i) },
    });
    (document.querySelector('ngm-gallery-preview button[aria-label="Download"]') as HTMLButtonElement).click();
    expect(got).toEqual([0]);
    ref.close();
    await ref.closed;
  });
});

describe('NgmUrlStore', () => {
  it('replaces an expired URL with a fresh one, and reports when nothing changed', async () => {
    const store = new NgmUrlStore();
    let n = 0;
    store.setResolver(() => Promise.resolve(`u${++n}`));
    const item = { id: 1 };
    store.ensure(item, 'big');
    await Promise.resolve();
    await Promise.resolve();
    expect(store.url(item, 'big')).toBe('u1');
    expect(await store.refresh(item, 'big')).toBeTrue();
    expect(store.url(item, 'big')).toBe('u2');
    store.setResolver(() => 'same');
    store.ensure(item, 'big');
    expect(await store.refresh(item, 'big')).toBeFalse();
    expect(store.url(item, 'big')).toBe('same');
  });

  it('marks a resolver failure and retries on demand', async () => {
    const store = new NgmUrlStore();
    let fail = true;
    store.setResolver(() => (fail ? Promise.reject(new Error('x')) : Promise.resolve('u')));
    const item = { id: 1 };
    store.ensure(item, 'big');
    await Promise.resolve();
    await Promise.resolve();
    expect(store.failed(item, 'big')).toBeTrue();
    fail = false;
    store.retry(item, 'big');
    await Promise.resolve();
    await Promise.resolve();
    expect(store.url(item, 'big')).toBe('u');
  });
});
