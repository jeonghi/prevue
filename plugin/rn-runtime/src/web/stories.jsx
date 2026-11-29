import React, { createContext } from 'react';

const metaKeys = ['title', 'id', 'component', 'args', 'render', 'decorators', 'parameters'];
const storyKeys = ['name', 'storyName', 'args', 'render', 'decorators', 'parameters'];
const projectKeys = ['args', 'decorators', 'parameters'];
const addonParameters = new Set([
  'a11y', 'actions', 'backgrounds', 'chromatic', 'controls', 'docs', 'highlight',
  'measure', 'msw', 'options', 'outline', 'react', 'test', 'viewport',
]);
const staticContext = new Set(['componentId', 'title', 'id', 'name', 'parameters', 'initialArgs', 'argTypes']);
const unsupportedContext = new Set([
  'argTypes', 'globals', 'initialGlobals', 'globalTypes', 'hooks', 'loaded', 'canvas', 'canvasElement',
  'abortSignal', 'step', 'playFunction', 'mount', 'updateArgs',
]);

function invalid(message) {
  throw Object.assign(new Error(message), { code: 'INVALID_STORY' });
}

function unsupported(feature) {
  throw Object.assign(new Error('Unsupported CSF ' + feature), { code: 'UNSUPPORTED_STORY' });
}

function isRecord(value) {
  return value !== null && typeof value === 'object' &&
    [Object.prototype, null].includes(Object.getPrototypeOf(value));
}

function mergeParameters(...levels) {
  const keys = new Set(levels.flatMap(level => Object.keys(level)));
  return Object.fromEntries(Array.from(keys, key => {
    const values = levels.filter(level => Object.hasOwn(level, key)).map(level => level[key]).filter(value => value !== undefined);
    return [key, values.length > 1 && values.every(isRecord) ? mergeParameters(...values) : values.at(-1)];
  }));
}

function projectAnnotations(module) {
  if (!module) return {};
  const { default: defaults = {}, ...named } = module;
  if (!isRecord(defaults)) unsupported('project annotations must be an object or named exports.');
  for (const key of Object.keys(named)) {
    if (Object.hasOwn(defaults, key) && defaults[key] !== named[key]) unsupported('ambiguous project annotation ' + key);
  }
  return { ...named, ...defaults };
}

function decorators(value) {
  if (value === undefined) return [];
  const list = Array.isArray(value) ? value : [value];
  if (!list.every(fn => typeof fn === 'function')) invalid('Each CSF decorator must be a function.');
  return list;
}

function exportLabel(name) {
  return name.replace(/[._-]+/g, ' ')
    .replace(/(?<=[a-z])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])|(?<=[a-zA-Z])(?=\d)|(?<=\d)(?=[a-zA-Z])/g, ' ')
    .replace(/(?:^|\s)\w/g, word => word.toUpperCase()).trim();
}

function slug(name) {
  return name.toLowerCase().replace(/[\s!-/:-@\[-`{-~’–—―′¿]+/g, '-').replace(/^-|-$/g, '');
}

function guardedContext(values) {
  return new Proxy(values, {
    get(target, key) {
      if (unsupportedContext.has(key)) unsupported('context.' + key);
      return target[key];
    },
  });
}

// The callable and JSX forms share this component. Each branch reads its own
// parent context, including when a decorator mounts two differently bound stories.
const NextStory = createContext(null);
function Story(update = {}) {
  return <NextStory.Consumer>{({ story, index, context }) => {
    const entries = Object.entries(update).filter(([key]) => !staticContext.has(key));
    const next = entries.length ? guardedContext({ ...context, ...Object.fromEntries(entries) }) : context;
    return <StoryLayer story={story} index={index} context={next} />;
  }}</NextStory.Consumer>;
}

function Decorator({ decorate, context }) { return decorate(Story, context); }
function StoryContent({ render, context }) { return render(context.args, context); }

function StoryLayer({ story, index, context }) {
  if (index < 0) return <StoryContent render={story.render} context={context} />;
  return <NextStory.Provider value={{ story, index: index - 1, context }}>
    <Decorator decorate={story.decorators[index]} context={context} />
  </NextStory.Provider>;
}

const canvas = { display: 'flex', flexDirection: 'column', minHeight: '100%', boxSizing: 'border-box' };
const layouts = {
  none: undefined,
  fullscreen: canvas,
  padded: { ...canvas, padding: '1rem' },
  centered: { ...canvas, padding: '1rem', justifyContent: 'center', alignItems: 'center' },
};

export function storyDefinition(module, { exportName, storyTitle }, projectModule) {
  const meta = module.default;
  const story = module[exportName];
  const project = projectAnnotations(projectModule);
  if (!isRecord(meta) || (!isRecord(story) && typeof story !== 'function')) invalid('CSF needs default meta and a named story.');
  for (const [annotations, keys, scope] of [[project, projectKeys, 'project'], [meta, metaKeys, 'meta'], [story, storyKeys, 'story']]) {
    for (const key of Object.keys(annotations)) if (!keys.includes(key)) unsupported(scope + ' annotation ' + key);
    for (const key of ['args', 'parameters']) {
      if (annotations[key] !== undefined && !isRecord(annotations[key])) invalid('CSF ' + key + ' must be an object.');
    }
  }
  const parameters = mergeParameters(project.parameters ?? {}, meta.parameters ?? {}, story.parameters ?? {});
  for (const key of Object.keys(parameters)) {
    if (addonParameters.has(key) || key.startsWith('__')) unsupported('parameter ' + key);
  }
  const layout = parameters.layout === undefined ? 'padded' : parameters.layout;
  if (typeof layout !== 'string' || !Object.hasOwn(layouts, layout)) unsupported('layout ' + String(layout));
  const args = { ...project.args, ...meta.args, ...story.args };
  const label = exportLabel(exportName);
  const title = meta.title ?? storyTitle;
  const identifier = meta.id ?? title;
  if (typeof title !== 'string' || typeof identifier !== 'string' || !slug(identifier)) invalid('CSF needs a valid title or component id.');
  const componentId = slug(identifier);
  const context = guardedContext({
    args, initialArgs: args, parameters, title, component: meta.component, componentId,
    id: componentId + '--' + slug(label),
    name: (typeof story !== 'function' && story.name) || story.storyName || label, viewMode: 'story',
  });
  const render = typeof story === 'function' ? story : story.render ?? meta.render;
  if (render !== undefined && typeof render !== 'function') invalid('CSF render must be a function.');
  if (!render && !meta.component) invalid('CSF needs a render function or a meta component.');
  const prepared = {
    render: render ?? ((props, ctx) => React.createElement(ctx.component, props)),
    decorators: [...decorators(story.decorators), ...decorators(meta.decorators), ...decorators(project.decorators)],
  };
  return {
    render() {
      const scene = <StoryLayer story={prepared} index={prepared.decorators.length - 1} context={context} />;
      return layout === 'none' ? scene : <div style={layouts[layout]}>{scene}</div>;
    },
  };
}
