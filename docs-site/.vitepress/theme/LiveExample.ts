// <LiveExample name="line-basic" />: a live chart made by docs-site/examples/<name>.ts (WART-53).
// The example file is also shown on the page as a code block (`<<<`), so the code and the chart come
// from one source. The module is imported on the client only, in `onMounted`, never during SSR.
import { defineComponent, h, onBeforeUnmount, onMounted, ref } from 'vue';

/** What every example file exports. */
export interface ExampleModule {
  mount(el: HTMLElement): unknown;
}

const loaders = import.meta.glob<ExampleModule>('../../examples/*.ts');

type Marked = HTMLElement & { __wasmchartChart?: unknown };

export default defineComponent({
  name: 'LiveExample',
  props: { name: { type: String, required: true } },
  setup(props) {
    const root = ref<Marked | null>(null);
    const box = ref<Marked | null>(null);
    let result: unknown;

    onMounted(async () => {
      const load = loaders[`../../examples/${props.name}.ts`];
      if (load === undefined) {
        console.error(`LiveExample: no example file docs-site/examples/${props.name}.ts`);
        return;
      }
      try {
        const mod = await load();
        const el = box.value;
        if (el === null) return;
        result = mod.mount(el);
        // The tests read the chart from here (X7): `[Symbol.for('wasmchart.test')].whenRendered()`.
        el.__wasmchartChart = result;
        if (root.value !== null) root.value.__wasmchartChart = result;
      } catch (err) {
        console.error(`LiveExample ${props.name}:`, err);
      }
    });

    onBeforeUnmount(() => {
      const r = result as { destroy?: () => void } | undefined;
      // A chart handle has `destroy`; an element is removed with its box.
      r?.destroy?.();
    });

    return () =>
      h('div', { class: 'live-example', 'data-live-example': props.name, ref: root }, [
        h('div', { class: 'live-example-box', ref: box }),
      ]);
  },
});
