/**
 * Figma workbench 闁?Client half.
 *
 * Registers a right-Sidebar tab type through the two public stages: the type
 * into `ctx.sidebarRightTabs`, the body into the keyed `sidebar.right.pane.tab`
 * seat under the same id. The workbench itself registers into the frame's
 * `main` seat, so a design is browsed at full size rather than inside a narrow
 * column.
 *
 * All Figma work happens on the Host; this module only posts to the loopback
 * route the Host registers. That keeps the OAuth token and the PAT out of the
 * browser entirely.
 *
 * @module @local/dsh-figma-mcp/client
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-figma-mcp',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    /** This package's tab-type identity; also the body's registration key. */
    const TAB_ID = '@local/dsh-figma-mcp/figma-workbench';

    /** Page kind the tab type opens under. */
    const TAB_KIND = 'figma-workbench';

    /** Host route the panel posts to. */
    const ROUTE = '/api/figma-workbench';

    /** Key the workbench registers under in the `main` slot, and its rail entry. */
    const STAGE_KEY = 'figma-stage';

    /**
     * Post one operation to the Host.
     * @param {string} action - operation name.
     * @param {object} [payload] - operation arguments.
     * @returns {Promise<object>} the Host's result, or a synthesized failure.
     */
    const pendingReads = new Map();
    function call(action, payload) {
      if (!['describeFile', 'outline', 'inspectNode', 'renderMany', 'fileVersion', 'pickNode', 'hitMap'].includes(action)) {
        return request(action, payload);
      }
      const key = JSON.stringify([action, payload]);
      if (pendingReads.has(key)) return pendingReads.get(key);
      const result = request(action, payload).finally(() => pendingReads.delete(key));
      pendingReads.set(key, result);
      return result;
    }

    async function request(action, payload) {
      try {
        const res = await fetch(ROUTE, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, payload }),
        });
        if (!res.ok) return { ok: false, reason: `http-${res.status}` };
        return await res.json();
      } catch (error) {
        return { ok: false, reason: 'network', message: String(error?.message ?? error) };
      }
    }

    /**
     * Turn a Host failure into one readable line.
     * @param {object} result - a failed Host result.
     * @returns {string} the line to show.
     */
    function describeFailure(result) {
      const reason = result?.reason ?? 'unknown';
      if (reason === 'no-pat') return 'No FIGMA_PAT credential 闁?paste a Figma link to browse a file.';
      if (reason === 'bad-file-key') return 'That does not look like a Figma link or file key.';
      if (reason === 'mcp') return `Figma MCP: ${result.message ?? 'call failed'}`;
      if (reason === 'nothing-to-undo') return 'Nothing to undo.';
      return result?.message ?? reason;
    }

    // ---------------------------------------------------------------- styles

    /** Border shorthand shared by every chrome edge. */
    const BORDER = '1px solid var(--dsw-alias-border-subtle, rgba(127,127,127,0.18))';

    /** Secondary-surface fill, used by buttons and read-only boxes. */
    const SURFACE = 'var(--dsw-alias-bg-secondary, rgba(127,127,127,0.08))';

    /** The accent, matching the host theme in both light and dark. */
    const ACCENT = 'var(--dsw-alias-accent-primary, #2675b8)';

    /** Small button, used in toolbars and panel headers. */
    const smallButton = {
      padding: '4px 10px',
      fontSize: 11.5,
      color: 'inherit',
      background: SURFACE,
      border: BORDER,
      borderRadius: 6,
      cursor: 'pointer',
      whiteSpace: 'nowrap',
    };

    /** Monospace text, for ids and numbers. */
    const mono = {
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    };

    /**
     * Panel styles for the narrow sidebar body.
     *
     * Colours come from `--dsw-alias-*` tokens only, so light and dark both work.
     */
    const styles = {
      root: {
        display: 'flex',
        flexDirection: 'column',
        height: '100%',
        minHeight: 0,
        font: 'inherit',
        color: 'var(--dsw-alias-text-primary, inherit)',
      },
      bar: {
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        padding: '8px 10px',
        borderBottom: BORDER,
        flex: '0 0 auto',
      },
      input: {
        flex: 1,
        minWidth: 0,
        padding: '4px 8px',
        fontSize: 12,
        color: 'inherit',
        background: SURFACE,
        border: '1px solid var(--dsw-alias-border-subtle, rgba(127,127,127,0.25))',
        borderRadius: 6,
        outline: 'none',
      },
      button: smallButton,
      primary: { background: ACCENT, borderColor: ACCENT, color: '#fff' },
      body: { flex: 1, minHeight: 0, display: 'flex', overflow: 'hidden' },
      list: {
        width: '46%',
        minWidth: 140,
        overflowY: 'auto',
        borderRight: BORDER,
        padding: 6,
      },
      preview: { flex: 1, minWidth: 0, overflow: 'auto', padding: 10 },
      row: {
        display: 'block',
        width: '100%',
        textAlign: 'left',
        padding: '6px 8px',
        marginBottom: 2,
        fontSize: 12,
        color: 'inherit',
        background: 'transparent',
        border: 'none',
        borderRadius: 6,
        cursor: 'pointer',
      },
      rowActive: { background: SURFACE },
      muted: { fontSize: 11, opacity: 0.6, lineHeight: 1.5 },
      image: { maxWidth: '100%', borderRadius: 6, border: BORDER },
      diff: { fontSize: 12, lineHeight: 1.6, marginTop: 8 },
      code: {
        ...mono,
        fontSize: 11,
        padding: '1px 4px',
        borderRadius: 4,
        background: SURFACE,
      },
    };

    // ------------------------------------------------------------ components

    /**
     * Group frames by their page, preserving first-seen order.
     *
     * The Host annotates every frame with `pageId`/`pageName`, so grouping is a
     * fold over the list rather than a second request.
     * @param {Array} frames - frames from `describeFile`.
     * @returns {Array<{ pageId: string, pageName: string, frames: Array }>} groups.
     */
    function groupByPage(frames) {
      const groups = new Map();
      for (const frame of frames) {
        const key = frame.pageId ?? '';
        if (!groups.has(key)) {
          groups.set(key, { pageId: key, pageName: frame.pageName ?? '', frames: [] });
        }
        groups.get(key).frames.push(frame);
      }
      return [...groups.values()];
    }

    /**
     * Render a change value for the diff.
     * @param {unknown} value - a change's `from` or `to`.
     * @returns {string} printable text.
     */
    function formatValue(value) {
      if (value === undefined) return '\u2014';
      if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
        return String(value);
      }
      try {
        return JSON.stringify(value);
      } catch {
        return String(value);
      }
    }

    /**
     * The change list awaiting approval.
     * @param {object} props - `{ proposal, busy, onApply, onDiscard }`.
     * @returns {object} the diff element.
     */
    function Proposal({ proposal, busy, onApply, onDiscard }) {
      if (proposal === null || proposal === undefined) {
        return h('div', { style: styles.muted }, 'No pending change. Ask the agent to propose one.');
      }
      return h(
        'div',
        null,
        h('div', { style: { fontWeight: 600, marginBottom: 6 } }, `Pending change ${proposal.id} \u00b7 ${proposal.fileKey}`),
        h(
          'ul',
          { style: { margin: 0, paddingLeft: 18 } },
          proposal.changes.map((change, index) =>
            h(
              'li',
              { key: index, style: styles.diff },
              h('code', { style: styles.code }, change.op),
              ' ',
              h('code', { style: styles.code }, change.nodeId),
              change.from !== undefined
                ? [' ', h('span', { style: styles.muted }, `${formatValue(change.from)} \u2192`)]
                : null,
              ' ',
              h('strong', null, formatValue(change.to)),
            ),
          ),
        ),
        h(
          'div',
          { style: { display: 'flex', gap: 6, marginTop: 10 } },
          h(
            'button',
            {
              type: 'button',
              style: { ...smallButton, ...styles.primary },
              disabled: busy,
              onClick: () => onApply(proposal.id),
            },
            busy ? 'Applying\u2026' : 'Apply',
          ),
          h(
            'button',
            { type: 'button', style: smallButton, disabled: busy, onClick: () => onDiscard(proposal.id) },
            'Discard',
          ),
        ),
      );
    }

    /**
     * The sidebar tab body.
     *
     * The framework passes the seat's hooks as props 闁?`useTabInfo` arrives here,
     * it is not imported. A body that reaches for the Sidebar package with
     * `require()` gets `undefined` and throws on the first render, which blanks
     * the whole panel without an error the user can see.
     *
     * This panel is the compact companion to the workbench: it lists the file's
     * frames and the pending change, and offers the jump into the full canvas.
     * @param {object} props - composed slot props; only `useTabInfo` is needed.
     * @returns {object} the panel element.
     */
    function FigmaPane(props) {
      const useTabInfo = props?.useTabInfo;
      if (typeof useTabInfo !== 'function') {
        return h(
          'div',
          { style: { padding: 12, fontSize: 12, opacity: 0.7 } },
          'Figma panel: the Sidebar did not provide useTabInfo.',
        );
      }
      useTabInfo();

      const [status, setStatus] = React.useState(null);
      const [projects, setProjects] = React.useState(null);
      const [fileKey, setFileKey] = React.useState(null);
      const [frames, setFrames] = React.useState(null);
      const [selected, setSelected] = React.useState(null);
      const [image, setImage] = React.useState(null);
      const [proposal, setProposal] = React.useState(null);
      const [error, setError] = React.useState(null);
      const [busy, setBusy] = React.useState(false);

      // Credential status once per mount: it decides whether the project list or
      // the paste-a-link box is the primary control.
      React.useEffect(() => {
        let live = true;
        void call('status').then((result) => {
          if (live) setStatus(result);
        });
        return () => {
          live = false;
        };
      }, []);

      // The project list is only reachable with a PAT; asking without one would
      // surface a failure the panel already explains.
      React.useEffect(() => {
        if (status?.pat?.configured !== true) return undefined;
        let live = true;
        void call('listProjects').then((result) => {
          if (!live) return;
          setProjects(result.ok ? (result.projects ?? []) : []);
        });
        return () => {
          live = false;
        };
      }, [status]);

      // Poll for a pending proposal. The agent writes it asynchronously, so
      // there is nothing to subscribe to; a slow poll is the honest shape.
      React.useEffect(() => {
        let live = true;
        const tick = async () => {
          const result = await call('listProposals');
          if (!live) return;
          if (result.ok) setProposal((result.proposals ?? [])[0] ?? null);
        };
        void tick();
        const timer = setInterval(() => void tick(), 4000);
        return () => {
          live = false;
          clearInterval(timer);
        };
      }, []);

      /** Open a file and list its frames. */
      const openFile = React.useCallback(async (target) => {
        const key = String(target ?? '').trim();
        if (key.length === 0) return;
        setBusy(true);
        setError(null);
        const result = await call('describeFile', { fileKey: key });
        setBusy(false);
        if (!result.ok) {
          setError(describeFailure(result));
          return;
        }
        setFileKey(result.fileKey);
        setFrames(result.frames);
        setSelected(null);
        setImage(null);
        try {
          window.localStorage?.setItem('figmaWorkbench.lastFile', result.fileKey);
        } catch {
          // A blocked storage write only costs the convenience.
        }
      }, []);

      /** Render one frame into the small preview. */
      const openFrame = React.useCallback(
        async (frame) => {
          if (fileKey === null) return;
          setSelected(frame);
          setBusy(true);
          const result = await call('screenshot', { fileKey, nodeId: frame.id, maxDimension: 900 });
          setBusy(false);
          if (result.ok && typeof result.url === 'string') setImage(result.url);
          else setImage(null);
        },
        [fileKey],
      );

      /** Apply the pending change. */
      const applyProposal = React.useCallback(async (id) => {
        setBusy(true);
        const result = await call('applyProposal', { id });
        setBusy(false);
        if (!result.ok) setError(describeFailure(result));
        else setProposal(null);
      }, []);

      /** Discard the pending change. */
      const discardProposal = React.useCallback(async (id) => {
        setBusy(true);
        const result = await call('discardProposal', { id });
        setBusy(false);
        if (!result.ok) setError(describeFailure(result));
        else setProposal(null);
      }, []);

      const patMissing = status !== null && status.pat?.configured !== true;

      return h(
        'div',
        { style: styles.root },
        h(
          'div',
          { style: styles.bar },
          h('input', {
            style: styles.input,
            placeholder: 'figma.com link or file key',
            defaultValue: '',
            onKeyDown: (event) => {
              if (event.key === 'Enter') void openFile(event.currentTarget.value);
            },
          }),
          h(
            'button',
            {
              type: 'button',
              style: smallButton,
              disabled: busy,
              onClick: (event) => void openFile(event.currentTarget.parentElement.querySelector('input').value),
            },
            busy ? '\u2026' : 'Open',
          ),
        ),
        patMissing
          ? h(
              'div',
              { style: { ...styles.muted, padding: '6px 10px' } },
              'No FIGMA_PAT credential. Paste a link above to read a file over MCP.',
            )
          : null,
        projects !== null && projects.length > 0
          ? h(
              'div',
              { style: { padding: '6px 10px', flex: '0 0 auto' } },
              h('div', { style: { ...styles.muted, marginBottom: 4, fontWeight: 600 } }, 'Projects'),
              h(
                'div',
                { style: { display: 'flex', flexWrap: 'wrap', gap: 4 } },
                projects.map((project) =>
                  h(
                    'button',
                    {
                      key: project.id,
                      type: 'button',
                      style: smallButton,
                      onClick: () => void openFile(project.id),
                      title: project.name,
                    },
                    project.name,
                  ),
                ),
              ),
            )
          : null,
        error !== null ? h('div', { style: { ...styles.muted, padding: '4px 10px' } }, error) : null,
        h(
          'div',
          { style: styles.body },
          h(
            'div',
            { style: styles.list },
            frames === null
              ? h('div', { style: styles.muted }, 'No file open.')
              : groupByPage(frames).map((group) =>
                  h(
                    'div',
                    { key: group.pageId || group.pageName, style: { marginBottom: 6 } },
                    group.pageName.length > 0
                      ? h(
                          'div',
                          { style: { ...styles.muted, marginBottom: 3, fontWeight: 600 } },
                          `${group.pageName} \u00b7 ${String(group.frames.length)}`,
                        )
                      : null,
                    group.frames.map((frame) =>
                      h(
                        'button',
                        {
                          key: frame.id,
                          type: 'button',
                          style:
                            selected !== null && selected.id === frame.id
                              ? { ...styles.row, ...styles.rowActive }
                              : styles.row,
                          onClick: () => void openFrame(frame),
                          title: `${frame.type} ${frame.id} \u00b7 ${String(frame.width)}\u00d7${String(frame.height)}`,
                        },
                        frame.name,
                      ),
                    ),
                  ),
                ),
          ),
          h(
            'div',
            { style: styles.preview },
            image !== null
              ? h('img', { src: image, style: styles.image, alt: selected?.id ?? '' })
              : h('div', { style: styles.muted }, busy ? 'Working\u2026' : 'Pick a frame.'),
            h('div', { style: { marginTop: 12 } }, h(Proposal, { proposal, busy, onApply: applyProposal, onDiscard: discardProposal })),
          ),
        ),
      );
    }

    // ---------------------------------------------------------- workbench view

    /**
     * Cross-mount memory for the workbench.
     *
     * The `main` slot renders with `entryKey: activePanelId`, so navigating away
     * and back unmounts this component and its `useState` is gone. Keeping the
     * last view in a module record makes the return trip instant.
     *
     * In-memory rather than `localStorage`: the frame list and the rendered image
     * URL are per-session values, and a stale URL from a previous launch would
     * 404. Only the file key is persisted across launches.
     */
    const workbenchMemory = {
      fileKey: '',
      pageId: '',
      nodeId: '',
      frames: null,
      image: null,
      zoom: null,
      expanded: null,
      leftOpen: true,
      rightOpen: true,
      pan: null,
      pageImage: null,
      pageSize: null,
      version: '',
    };

    /** Zoom bounds. `null` means "fit the viewport". */
    const MIN_ZOOM = 0.05;
    const MAX_ZOOM = 8;

    /** Layer-tree glyphs, one per Figma node kind. */
    const LAYER_GLYPH = {
      FRAME: '#',
      COMPONENT: '\u25c8',
      COMPONENT_SET: '\u25c8',
      INSTANCE: '\u25c8',
      GROUP: '\u25a3',
      TEXT: 'T',
      RECTANGLE: '\u25ad',
      ELLIPSE: '\u25ef',
      VECTOR: '\u270e',
      LINE: '\uff0f',
      CANVAS: '\u25a4',
      SECTION: '\u25a4',
      BOOLEAN_OPERATION: '\u270e',
      SLICE: '\u2b1a',
    };

    /**
     * Glyph for a layer kind.
     * @param {string} type - uppercase Figma node type.
     * @returns {string} one character.
     */
    function layerGlyph(type) {
      return LAYER_GLYPH[type] ?? '\u00b7';
    }

    /**
     * Inspector sections, in the order the Figma inspector reads them.
     *
     * Each field is `[label, key, kind]`. `kind` drives the control: `color`
     * draws a swatch, everything else is a read-only value box.
     */
    const INSPECTOR_GROUPS = [
      {
        title: 'Layout',
        fields: [
          ['Width', 'width', 'number'],
          ['Height', 'height', 'number'],
          ['X', 'x', 'number'],
          ['Y', 'y', 'number'],
          ['Rotation', 'rotation', 'number'],
          ['Direction', 'layoutMode', 'text'],
          ['Gap', 'itemSpacing', 'number'],
          ['Padding top', 'paddingTop', 'number'],
          ['Padding right', 'paddingRight', 'number'],
          ['Padding bottom', 'paddingBottom', 'number'],
          ['Padding left', 'paddingLeft', 'number'],
          ['Align', 'primaryAxisAlignItems', 'text'],
          ['Cross align', 'counterAxisAlignItems', 'text'],
          ['Clip content', 'clipsContent', 'text'],
        ],
      },
      {
        title: 'Appearance',
        fields: [
          ['Fill', 'fillHex', 'color'],
          ['Fill variable', 'fillBound', 'text'],
          ['Corner radius', 'cornerRadius', 'number'],
          ['Opacity', 'opacity', 'number'],
          ['Stroke', 'strokeWeight', 'number'],
        ],
      },
      {
        title: 'Typography',
        fields: [
          ['Characters', 'characters', 'text'],
          ['Font', 'fontFamily', 'text'],
          ['Style', 'fontStyle', 'text'],
          ['Size', 'fontSize', 'number'],
          ['Line height', 'lineHeight', 'number'],
        ],
      },
      {
        title: 'Instance',
        fields: [['Component', 'componentId', 'text']],
      },
    ];

    /** Read only top-level geometry for first paint; expand subtrees on demand. */
    function loadOutline(fileKey, nodeId, force = false) {
      return call('outline', { fileKey, nodeId, maxDepth: 1, maxRows: 400, force });
    }

    /**
     * Read one subtree's children, for an expand click.
     *
     * Deeper than the first paint because the user has now asked for it: at
     * this point the wait is attributable to a specific gesture rather than to
     * the panel merely opening.
     * @param {string} fileKey - file key.
     * @param {string} nodeId - the row being expanded.
     * @returns {Promise<object>} the Host result.
     */
    function expandOutline(fileKey, nodeId) {
      return call('outline', { fileKey, nodeId, maxDepth: 3, maxRows: 400 });
    }

    /**
     * One row in the layer tree.
     *
     * Indentation is a left padding rather than nested containers: a page can
     * nest eight levels and nested `div`s make the rows impossible to align with
     * the disclosure triangles.
     * @param {object} props - `{ row, active, expanded, onSelect, onToggle }`.
     * @returns {object} the row element.
     */
    function LayerRow({ row, active, expanded, onSelect, onToggle }) {
      const [hover, setHover] = React.useState(false);
      const indent = 8 + row.depth * 13;
      return h(
        'div',
        {
          onMouseEnter: () => setHover(true),
          onMouseLeave: () => setHover(false),
          onClick: () => onSelect(row),
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: 5,
            padding: `3px 8px 3px ${String(indent)}px`,
            cursor: 'pointer',
            fontSize: 11.5,
            lineHeight: '18px',
            borderRadius: 4,
            margin: '0 4px',
            background: active ? ACCENT : hover ? SURFACE : 'transparent',
            color: active ? '#fff' : 'inherit',
            userSelect: 'none',
          },
          title: `${row.type} \u00b7 ${row.id}`,
        },
        row.hasChildren
          ? h(
              'span',
              {
                onClick: (event) => {
                  // The triangle expands; the rest of the row selects.
                  event.stopPropagation();
                  onToggle(row);
                },
                style: {
                  width: 11,
                  flex: '0 0 auto',
                  fontSize: 8,
                  opacity: active ? 0.9 : 0.55,
                  transform: expanded ? 'rotate(90deg)' : 'none',
                  transition: 'transform .12s',
                  textAlign: 'center',
                },
              },
              '\u25b6',
            )
          : h('span', { style: { width: 11, flex: '0 0 auto' } }),
        h(
          'span',
          {
            style: {
              width: 12,
              flex: '0 0 auto',
              fontSize: 9,
              opacity: active ? 0.9 : 0.5,
              textAlign: 'center',
            },
          },
          layerGlyph(row.type),
        ),
        h(
          'span',
          {
            style: {
              flex: 1,
              minWidth: 0,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            },
          },
          row.name || row.type,
        ),
      );
    }

    /**
     * One inspector field row, editable.
     *
     * Numbers and text commit on blur or Enter rather than on every keystroke:
     * each commit is a Plugin API round trip into the user's open Figma file,
     * so typing "120" must not send three edits. `Escape` abandons the draft.
     *
     * `readOnly` rows (ids, computed values) render as plain text, because
     * writing them would either throw or be meaningless.
     * @param {object} props - `{ label, value, kind, readOnly, onCommit }`.
     * @returns {object} the row element.
     */
    function FieldRow({ label, value, kind, readOnly, onCommit }) {
      const text = value === undefined ? '' : String(value);
      // Draft state exists only while the input is focused-dirty; when the node
      // changes underneath (another layer selected, or an edit landed) the
      // displayed value must follow the document, not the stale draft.
      const [draft, setDraft] = React.useState(null);
      const shown = draft === null ? text : draft;

      React.useEffect(() => { setDraft(null); }, [text]);

      const commit = () => {
        if (draft === null) return;
        const next = draft;
        setDraft(null);
        if (next === text) return;
        if (onCommit === undefined) return;
        onCommit(label, next, kind);
      };

      const editable = readOnly !== true && onCommit !== undefined;

      return h(
        'div',
        { style: { display: 'flex', alignItems: 'center', gap: 8, padding: '4px 0', minWidth: 0 } },
        h(
          'span',
          {
            style: {
              flex: '0 0 82px',
              fontSize: 11,
              opacity: 0.6,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
            },
          },
          label,
        ),
        kind === 'color'
          ? h('span', {
              title: text,
              style: { width: 18, height: 18, flex: '0 0 auto', borderRadius: 4,
                background: text, border: BORDER },
            })
          : null,
        h(
          editable
            ? 'input'
            : 'span',
          editable
            ? {
                type: 'text',
                value: shown,
                onChange: (e) => setDraft(e.currentTarget.value),
                onBlur: commit,
                onKeyDown: (e) => {
                  if (e.key === 'Enter') { e.currentTarget.blur(); }
                  if (e.key === 'Escape') { setDraft(null); e.currentTarget.blur(); }
                },
                spellCheck: false,
                style: {
                  ...mono,
                  flex: 1,
                  minWidth: 0,
                  fontSize: 11,
                  height: 26,
                  padding: '0 8px',
                  borderRadius: 4,
                  outline: 'none',
                  color: 'inherit',
                  border: '1px solid var(--dsw-alias-border-subtle, rgba(127,127,127,0.25))',
                  background: SURFACE,
                },
              }
            : {
                style: {
                  ...mono,
                  flex: 1,
                  fontSize: 11,
                  padding: '2px 6px',
                  borderRadius: 4,
                  border: '1px solid var(--dsw-alias-border-subtle, rgba(127,127,127,0.25))',
                  background: SURFACE,
                  minWidth: 0,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                },
              },
          editable ? null : shown,
        ),
      );
    }

    /**
     * The properties column.
     *
     * Reads the same node document Figma shows, projected by the Host onto the
     * fields a person reads. Section headers are collapsible because the full
     * list is longer than one screen.
     *
     * Every row is editable except the identity ones. A commit calls
     * `onCommit(key, value)`, which the workbench turns into a Plugin API write
     * — the change lands in the user's open Figma file immediately.
     * @param {object} props - `{ node, busy, onCommit, saving }`.
     * @returns {object} the panel element.
     */
    function InspectorPanel({ node, busy, onCommit, saving }) {
      const [collapsed, setCollapsed] = React.useState({});

      if (node === null) {
        return h(
          'div',
          { style: { padding: 14, fontSize: 11.5, opacity: 0.6, lineHeight: 1.7 } },
          busy ? '正在读取控件属性…' : '悬停查看控件信息，点击后在这里检查和编辑属性。',
        );
      }

      const toggle = (title) => setCollapsed((prev) => ({ ...prev, [title]: prev[title] !== true }));

      return h(
        'div',
        { style: { overflowY: 'auto', height: '100%', paddingBottom: 16 } },
        h(
          'div',
          { style: { padding: '10px 14px 8px', borderBottom: BORDER } },
          h(
            'div',
            {
              style: {
                fontSize: 13,
                fontWeight: 600,
                marginBottom: 6,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              },
            },
            node.name,
          ),
          h(
            'div',
            { style: { ...mono, fontSize: 10.5, opacity: 0.55, display: 'flex', gap: 8, alignItems: 'center' } },
            h('span', null, `${node.type} \u00b7 ${node.id}`),
            saving ? h('span', { style: { color: ACCENT } }, 'saving\u2026') : null,
          ),
        ),
        h('div', { style: { display: 'flex', gap: 8, padding: '12px 14px', borderBottom: BORDER } },
          h('span', { style: { ...mono, background: SURFACE, borderRadius: 5, padding: '5px 9px', fontSize: 11 } }, `W ${node.width ?? '—'}`),
          h('span', { style: { ...mono, background: SURFACE, borderRadius: 5, padding: '5px 9px', fontSize: 11 } }, `H ${node.height ?? '—'}`),
        ),
        node.type === 'TEXT' ? h('div', { style: { padding: '12px 14px', borderBottom: BORDER } },
          h('div', { style: { padding: '20px 12px', borderRadius: 8, background: SURFACE, textAlign: 'center',
            fontFamily: node.fontFamily, fontSize: 24, lineHeight: 1.5, color: node.fillHex,
            overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' } }, node.characters || 'Ag'),
          h('div', { style: { fontSize: 10, opacity: 0.6, marginTop: 8 } },
            `${node.fontFamily ?? ''} · ${node.fontSize ?? '—'} px`),
        ) : null,
        INSPECTOR_GROUPS.map((group) => {
          const rows = group.fields.filter(([, key]) => node[key] !== undefined);
          if (rows.length === 0) return null;
          const isCollapsed = collapsed[group.title] === true;
          return h(
            'div',
            { key: group.title, style: { borderBottom: BORDER, paddingBottom: 6 } },
            h(
              'div',
              {
                onClick: () => toggle(group.title),
                style: {
                  display: 'flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '8px 14px 5px',
                  fontSize: 10.5,
                  fontWeight: 600,
                  letterSpacing: '.04em',
                  textTransform: 'uppercase',
                  opacity: 0.55,
                  cursor: 'pointer',
                  userSelect: 'none',
                },
              },
              h(
                'span',
                {
                  style: {
                    fontSize: 7,
                    transform: isCollapsed ? 'none' : 'rotate(90deg)',
                    transition: 'transform .12s',
                  },
                },
                '\u25b6',
              ),
              group.title,
            ),
            isCollapsed
              ? null
              : h(
                  'div',
                  { style: { padding: '0 14px 6px' } },
                  rows.map(([label, key, kind]) =>
                    h(FieldRow, {
                      key,
                      label,
                      value: node[key],
                      kind,
                      // Identity, variables and instance links are not writable
                      // through a property panel; the rest are.
                      readOnly: key === 'fillBound' || key === 'componentId' || key === 'characters',
                      onCommit:
                        onCommit === undefined
                          ? undefined
                          : (rowLabel, next, rowKind) => onCommit(key, next, rowKind),
                    }),
                  ),
                ),
          );
        }),
        node.componentProperties !== undefined
          ? h(
              'div',
              null,
              h(
                'div',
                {
                  style: {
                    padding: '8px 14px 5px',
                    fontSize: 10.5,
                    fontWeight: 600,
                    letterSpacing: '.04em',
                    textTransform: 'uppercase',
                    opacity: 0.55,
                  },
                },
                'Component properties',
              ),
              h(
                'div',
                { style: { padding: '0 14px 6px' } },
                Object.entries(node.componentProperties).map(([propName, value]) =>
                  h(FieldRow, { key: propName, label: propName, value, kind: 'text' }),
                ),
              ),
            )
          : null,
      );
    }

    /**
     * Rail glyph for the workbench entry.
     *
     * Drawn rather than imported: Harness Client packages are not loadable
     * modules, so the icon is a plain SVG using `currentColor` so it follows
     * the rail's own colour in both themes.
     * @returns {object} the icon element.
     */
    function FigmaRailIcon() {
      return h(
        'svg',
        {
          viewBox: '0 0 24 24',
          width: 18,
          height: 18,
          fill: 'none',
          stroke: 'currentColor',
          strokeWidth: 1.8,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
          'aria-hidden': true,
        },
        h('rect', { x: 3, y: 4, width: 18, height: 16, rx: 2 }),
        h('path', { d: 'M3 9h18' }),
        h('path', { d: 'M9 9v11' }),
      );
    }

    /**
     * The workbench.
     *
     * Three columns, matching the shape of a design tool: pages and layers on the
     * left, the canvas in the middle, properties on the right. This replaces the
     * earlier single-image stage 闁?a 1606px frame reviewed one-at-a-time gave no
     * way to reach a layer or read its numbers.
     *
     * Everything Figma-specific happens on the Host; this component only posts to
     * the loopback route, which keeps the OAuth token and the PAT out of the
     * browser.
     * @returns {object} the workbench element.
     */
    function FigmaWorkbench({ layout }) {
      const [fileKey, setFileKey] = React.useState(workbenchMemory.fileKey);
      const [frames, setFrames] = React.useState(workbenchMemory.frames);
      const [pageId, setPageId] = React.useState(workbenchMemory.pageId);
      const [nodeId, setNodeId] = React.useState(workbenchMemory.nodeId);
      const [image, setImage] = React.useState(workbenchMemory.image);
      const [zoom, setZoom] = React.useState(workbenchMemory.zoom);
      const [error, setError] = React.useState(null);
      const [busy, setBusy] = React.useState(false);
      const [stage, setStage] = React.useState('');

      // Layer outline for the open page, plus which rows are expanded.
      const [outline, setOutline] = React.useState(null);
      const [expanded, setExpanded] = React.useState(workbenchMemory.expanded ?? {});
      const [outlineBusy, setOutlineBusy] = React.useState(false);

      // The inspected document for the selected node.
      const [inspected, setInspected] = React.useState(null);
      const [inspecting, setInspecting] = React.useState(false);
      const inspectRequestRef = React.useRef(0);
      const pageRequestRef = React.useRef(0);
      const fileRequestRef = React.useRef(0);
      const [selectionBounds, setSelectionBounds] = React.useState(null);
      const [hovered, setHovered] = React.useState(null);
      const hoverRequestRef = React.useRef(0);
      const hoverTimerRef = React.useRef(null);
      const hitMapsRef = React.useRef(new Map());
      const pointerRef = React.useRef(null);
      const [outlineRevision, setOutlineRevision] = React.useState(0);
      const pageBounds = React.useMemo(() => {
        const boxes = (outline ?? []).filter((r) => r.depth === 1 && r.visible)
          .map((r) => r.renderBounds ?? r.bounds).filter(Boolean);
        if (!boxes.length) return null;
        const x = Math.min(...boxes.map((b) => b.x));
        const y = Math.min(...boxes.map((b) => b.y));
        return { x, y, width: Math.max(...boxes.map((b) => b.x + b.width)) - x,
          height: Math.max(...boxes.map((b) => b.y + b.height)) - y };
      }, [outline]);

      const [linkOpen, setLinkOpen] = React.useState(false);

      // Side panels collapse so the canvas can take the full width. Persisted
      // in the module record, because a reviewer who hid the layers is telling
      // us what they want to look at on the next visit too.
      const [leftOpen, setLeftOpen] = React.useState(workbenchMemory.leftOpen !== false);
      const [rightOpen, setRightOpen] = React.useState(workbenchMemory.rightOpen !== false);

      // The whole page as one exported SVG. Figma's renderer lays out every
      // frame at its real position, so this is the canvas: no per-frame
      // stitching, no coordinate maths, no alignment drift.
      const [pageImage, setPageImage] = React.useState(workbenchMemory.pageImage ?? null);
      const [pageBusy, setPageBusy] = React.useState(false);
      // A property write is in flight. Distinct from usy, which covers reads,
      // so the panel can show progress without blanking the canvas.
      const [saving, setSaving] = React.useState(false);
      // Intrinsic size of that render, used for the fit calculation.
      const [pageSize, setPageSize] = React.useState(workbenchMemory.pageSize ?? null);

      // The file revision the page render was made from. Polling this cheap
      // string is how live updates work without re-rendering on a timer.
      const versionRef = React.useRef(workbenchMemory.version ?? '');
      // The page the poll should re-render. A ref because the interval closure
      // is created once and would otherwise capture the first page forever.
      const activePageIdRef = React.useRef(workbenchMemory.pageId ?? '');

      // Infinite canvas: a pannable plane at an arbitrary offset, rather than a
      // scroll container sized to the image. `pan` is the translation in screen
      // pixels; `zoom === null` means "fit", resolved against the rendered page size.
      const [pan, setPan] = React.useState(workbenchMemory.pan ?? { x: 0, y: 0 });
      const viewportRef = React.useRef(null);
      const planeRef = React.useRef(null);
      const zoomRef = React.useRef(zoom);
      const panRef = React.useRef(pan);
      const draggingRef = React.useRef(false);
      const dragCleanupRef = React.useRef(null);
      const [dragging, setDragging] = React.useState(false);

      // Mirror state into the module record so a remount resumes here.
      React.useEffect(() => {
        workbenchMemory.fileKey = fileKey;
        workbenchMemory.frames = frames;
        workbenchMemory.pageId = pageId;
        workbenchMemory.nodeId = nodeId;
        workbenchMemory.image = image;
        workbenchMemory.zoom = zoom;
        workbenchMemory.expanded = expanded;
        workbenchMemory.leftOpen = leftOpen;
        workbenchMemory.rightOpen = rightOpen;
        workbenchMemory.pan = pan;
        workbenchMemory.pageImage = pageImage;
        workbenchMemory.pageSize = pageSize;
        workbenchMemory.version = versionRef.current;
        zoomRef.current = zoom;
        panRef.current = pan;
      }, [fileKey, frames, pageId, nodeId, image, zoom, expanded, leftOpen, rightOpen, pan, pageImage, pageSize]);

      // Pages, derived from the frame list rather than a second request.
      const pages = React.useMemo(() => {
        if (frames === null) return [];
        const seen = new Map();
        for (const frame of frames) {
          const key = frame.pageId ?? '';
          if (!seen.has(key)) seen.set(key, { id: key, name: frame.pageName ?? '', frames: [] });
          seen.get(key).frames.push(frame);
        }
        return [...seen.values()];
      }, [frames]);

      const activePage = pages.find((page) => page.id === pageId) ?? pages[0] ?? null;
      const activePageId = activePage === null ? '' : activePage.id;
      const scopeRef = React.useRef({ fileKey, nodeId, pageId: activePageId });
      scopeRef.current = { fileKey, nodeId, pageId: activePageId };

      React.useLayoutEffect(() => {
        // AppFrame marks its collapsed state; use the documented layout action.
        const wasExpanded = document.querySelector('[data-sidebar-collapsed]') === null;
        if (wasExpanded) layout.toggleSidebar();
        return () => {
          if (wasExpanded && document.querySelector('[data-sidebar-collapsed]')) layout.toggleSidebar();
        };
      }, [layout]);

      React.useEffect(() => {
        hitMapsRef.current = new Map();
        ++hoverRequestRef.current;
        setHovered(null);
        if (hoverTimerRef.current !== null) clearTimeout(hoverTimerRef.current);
        hoverTimerRef.current = null;
        pointerRef.current = null;
      }, [fileKey, activePageId, outlineRevision]);

      /** Read properties without exporting the selected node's entire subtree. */
      const show = React.useCallback(async (key, id) => {
        if (key.length === 0 || id.length === 0) return;
        const request = ++inspectRequestRef.current;
        setInspecting(true);
        setInspected(null);
        setError(null);
        // Only the property read is awaited here. The full-resolution render is
        // not: the canvas already holds every frame's thumbnail from
        // page bitmap, so re-rendering this one node would add seconds to every
        // click to redraw pixels already on screen.
        const described = await call('inspectNode', { fileKey: key, nodeId: id });
        if (request !== inspectRequestRef.current) return;
        setInspecting(false);
        setInspected(described.ok ? described.node : null);
        if (described.ok) {
          const n = described.node;
          setSelectionBounds({ x: n.x, y: n.y, width: n.width, height: n.height });
        }
        if (!described.ok) setError(describeFailure(described));
      }, []);

      /** Export one vector page; cache revisits and force export after changes. */
      const loadPageImage = React.useCallback(async (key, page, force = false) => {
        if (key.length === 0 || page.length === 0) return;
        const request = ++pageRequestRef.current;
        setPageBusy(true);
        setError(null);
        const result = await call('renderMany', { fileKey: key, nodeIds: [page], format: 'svg', scale: 1, force });
        if (request !== pageRequestRef.current) return;
        setPageBusy(false);
        if (!result.ok) {
          setError(describeFailure(result));
          return;
        }
        const url = result.images?.[page];
        if (typeof url !== 'string') {
          setError('Figma returned no image for this page.');
          return;
        }
        setPageImage(url);
        return true;
      }, []);

      const refreshCanvas = React.useCallback(() => {
        setOutlineRevision((value) => value + 1);
        void loadPageImage(fileKey, activePageIdRef.current, true);
      }, [fileKey, loadPageImage]);

      /**
       * Commit one property edit through the Plugin API.
       *
       * The value arrives as a string from the input; it is coerced here by the
       * field's kind, because the Plugin API is strict — assigning the string
       * "120" to `x` stores NaN and silently corrupts the node.
       *
       * After the write the node document is re-read: the Plugin API's own
       * clamping (e.g. width cannot go negative) means the value Figma accepted
       * may differ from the one sent, and the panel should show what the
       * document actually holds.
       * @param {string} key - property name.
       * @param {string} raw - the input text.
       * @param {string} kind - `number`, `color`, or `text`.
       */
      const commitEdit = React.useCallback(
        async (key, raw, kind) => {
          if (fileKey.length === 0 || nodeId.length === 0) return;
          let value = raw;
          if (kind === 'number') {
            const parsed = Number(raw);
            if (!Number.isFinite(parsed)) {
              setError(`${key} needs a number`);
              return;
            }
            value = parsed;
          } else if (kind === 'color') {
            // Accept `#rgb`, `#rrggbb`, `#rrggbbaa`.
            const text = String(raw).trim();
            if (!/^#?[0-9a-fA-F]{3,8}$/.test(text)) {
              setError(`${key} needs a hex colour like #12304a`);
              return;
            }
            const hex = text.replace(/^#/, '');
            const full = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
            if (full.length !== 6 && full.length !== 8) {
              setError(`${key} needs 3, 6 or 8 hex digits`);
              return;
            }
            const channel = (offset) => parseInt(full.slice(offset, offset + 2), 16) / 255;
            value = [
              {
                type: 'SOLID',
                color: { r: channel(0), g: channel(2), b: channel(4) },
                opacity: full.length === 8 ? channel(6) : 1,
              },
            ];
          } else if (key === 'visible') {
            value = raw === true || raw === 'true';
          } else if (key === 'clipsContent') {
            value = raw === true || raw === 'true';
          }

          setSaving(true);
          setError(null);
          const result = await call('editNode', { fileKey, nodeId, props: { [key]: value } });
          setSaving(false);

          if (!result.ok) {
            setError(result.message ?? describeFailure(result));
            return;
          }
          if (Array.isArray(result.skipped) && result.skipped.length > 0) {
            setError(`${key} was not applied: ${String(result.skipped[0])}`);
          }
          // Live canvas: re-read the node so the panel reflects what landed.
          if (scopeRef.current.fileKey === fileKey) {
            if (scopeRef.current.nodeId === nodeId) void show(fileKey, nodeId);
            refreshCanvas();
          }
        },
        [fileKey, nodeId, show, refreshCanvas],
      );

      /** Revert the last direct edit. */
      const undoEdit = React.useCallback(async () => {
        setSaving(true);
        const result = await call('undoEdit');
        setSaving(false);
        if (!result.ok) {
          setError(describeFailure(result));
          return;
        }
        if (fileKey.length > 0 && nodeId.length > 0) void show(fileKey, nodeId);
        refreshCanvas();
      }, [fileKey, nodeId, show, refreshCanvas]);

      /**
       * Check whether the file changed, and re-render the batch if it did.
       *
       * `fileVersion` reads depth 1 (~1.5 KB) rather than the file body, so a
       * poll every few seconds is close to free. Comparing the revision string
       * is what makes the canvas track edits 闁?a timer alone would either
       * re-render constantly or lag behind.
       * @param {string} key - file key.
       * @param {Array} list - frames to re-render on a change.
       */
      const checkVersion = React.useCallback(
        async (key) => {
          if (key.length === 0) return;
          const result = await call('fileVersion', { fileKey: key });
          if (scopeRef.current.fileKey !== key) return;
          if (!result.ok || typeof result.version !== 'string' || result.version.length === 0) return;
          if (result.version === versionRef.current) return;
          setStage('File changed \u2014 refreshing\u2026');
          setOutlineRevision((value) => value + 1);
          const selected = scopeRef.current.nodeId;
          if (selected) void show(key, selected);
          void call('describeFile', { fileKey: key }).then((described) => {
            if (scopeRef.current.fileKey === key && described.ok) setFrames(described.frames);
          });
          const refreshed = await loadPageImage(key, activePageIdRef.current, true);
          if (refreshed && scopeRef.current.fileKey === key) versionRef.current = result.version;
          setStage('');
        },
        [loadPageImage, show],
      );

      /**
       * Load a file's frames and open its first page.
       * @param {string} target - file key or Figma URL.
       */
      const loadFile = React.useCallback(
        async (target) => {
          const key = String(target ?? '').trim();
          if (key.length === 0) return;
          const request = ++fileRequestRef.current;
          ++pageRequestRef.current;
          ++inspectRequestRef.current;
          setBusy(true);
          setStage('Loading file\u2026');
          setError(null);
          const result = await call('describeFile', { fileKey: key });
          if (request !== fileRequestRef.current) return;
          if (!result.ok) {
            setBusy(false);
            setStage('');
            setError(describeFailure(result));
            return;
          }
          setFileKey(result.fileKey);
          setFrames(result.frames);
          setImage(null);
          setInspected(null);
          setOutline(null);
          setPageImage(null);
          setPageSize(null);
          setPageId('');
          setNodeId('');
          versionRef.current = [result.version, result.lastModified].filter(Boolean).join('|');
          setBusy(false);
          setStage('');
          try {
            window.localStorage?.setItem('figmaWorkbench.lastFile', result.fileKey);
          } catch {
            // A blocked storage write only costs the convenience.
          }
          // Open the first page, then its first frame.
          //
          // The layer outline and the batched thumbnail render are kicked off
          // here rather than left to effects, so all three reads overlap instead
          // of queueing. They hit different endpoints and none needs another's
          // result.
          const first = result.frames[0];
          if (first !== undefined) {
            setPageId(first.pageId ?? '');
            setNodeId(first.id);
            // Reopening the same page does not trigger the page-change effect.
            if (scopeRef.current.fileKey === result.fileKey && scopeRef.current.pageId === first.pageId) {
              setOutlineRevision((value) => value + 1);
              void loadPageImage(result.fileKey, first.pageId, true);
            }
            void show(result.fileKey, first.id);
          }
        },
        [show, loadPageImage],
      );

      // Restore the last file. A remount within the session already has
      // everything from `workbenchMemory`; re-fetching would flash the canvas.
      React.useEffect(() => {
        if (workbenchMemory.frames !== null) return;
        let saved;
        try {
          saved = window.localStorage?.getItem('figmaWorkbench.lastFile');
        } catch {
          saved = undefined;
        }
        if (typeof saved === 'string' && saved.length > 0) void loadFile(saved);
        // Mount-only: `loadFile` is stable, and re-running would reload after
        // every frame switch.
      }, []);

      // Load the layer outline whenever the open page changes.
      //
      // This runs in parallel with `show()` rather than after it: the two hit
      // different Figma endpoints and neither needs the other's result, so
      // serialising them would add the slower one's latency to the faster one's.
      React.useEffect(() => {
        if (fileKey.length === 0 || activePageId.length === 0) return undefined;
        let live = true;
        setOutlineBusy(true);
        setOutline(null);
        void loadOutline(fileKey, activePageId, outlineRevision > 0).then((result) => {
          if (!live) return;
          setOutlineBusy(false);
          if (result.ok) setOutline(result.rows);
          else setOutline(null);
        });
        return () => {
          live = false;
        };
      }, [fileKey, activePageId, outlineRevision]);

      // Switching pages must replace the canvas too, not just the layer list.
      React.useEffect(() => {
        activePageIdRef.current = activePageId;
        setPageImage(null);
        setPageSize(null);
        setSelectionBounds(null);
        setZoom(null);
        setPan({ x: 0, y: 0 });
        if (fileKey && activePageId) void loadPageImage(fileKey, activePageId);
        return () => { ++pageRequestRef.current; };
      }, [fileKey, activePageId, loadPageImage]);

      // Poll the file revision so the canvas tracks edits.
      //
      // A design review is exactly the situation where the file changes under
      // you while you are looking at it. The poll reads depth 1 (~1.5 KB), so
      // the cost is negligible; a re-render only happens when the revision
      // string actually moved. Paused while the tab is hidden, because a
      // background poll would spend calls on a canvas nobody is watching.
      React.useEffect(() => {
        if (fileKey.length === 0 || frames === null) return undefined;
        let live = true;
        let pending = false;
        const tick = async () => {
          if (!live || pending || document.visibilityState === 'hidden') return;
          pending = true;
          try { await checkVersion(fileKey); } finally { pending = false; }
        };
        const timer = setInterval(tick, 5000);
        return () => {
          live = false;
          clearInterval(timer);
        };
      }, [fileKey, frames, checkVersion]);

      /** Select a layer and render it. */
      const selectNode = React.useCallback(
        (row) => {
          if (fileKey.length === 0) return;
          setNodeId(row.id);
          setSelectionBounds(row.bounds ?? null);
          setRightOpen(true);
          void show(fileKey, row.id);
        },
        [fileKey, show],
      );

      /**
       * Expand or collapse one outline row.
       *
       * Expanding a row whose children are not in the current outline fetches
       * that subtree and splices it in, rather than the page having been read
       * deeply enough up front to cover every level. That is the whole point of
       * the shallow first read: a 32-frame page is 0.88 MB at depth 3 versus
       * 8.55 MB unbounded, and most of those deeper nodes are never opened.
       *
       * Splicing is done on the flat row list 闁?the children of a row are the
       * contiguous run directly after it whose depth is one greater 闁?so the
       * outline stays a flat array and the existing visibility walk keeps
       * working unchanged.
       *
       * The fetch is started outside any state updater: an updater must be pure,
       * and React may invoke it twice under StrictMode, which would send the
       * same request twice. `inflight` is a ref because it must be read and
       * written synchronously across clicks without causing a render.
       * @param {object} row - the row being toggled.
       */
      const inflightRef = React.useRef(new Set());
      const toggleRow = React.useCallback(
        (row) => {
          const isOpen = expanded[row.id] === true;
          setExpanded((prev) => ({ ...prev, [row.id]: !isOpen }));
          if (isOpen || !row.hasChildren) return;
          if (fileKey.length === 0) return;

          // Children already in the list: nothing to fetch.
          const at = outline === null ? -1 : outline.findIndex((r) => r.id === row.id && r.depth === row.depth);
          if (at >= 0 && !row.partial) {
            const next = outline[at + 1];
            if (next !== undefined && next.depth === row.depth + 1) return;
          }
          if (inflightRef.current.has(row.id)) return;
          inflightRef.current.add(row.id);
          const scope = scopeRef.current;

          void expandOutline(fileKey, row.id)
            .then((result) => {
              if (scopeRef.current.fileKey !== scope.fileKey || scopeRef.current.pageId !== scope.pageId) return;
              if (!result.ok || !Array.isArray(result.rows)) return;
              // Drop the fetched root itself; its children are what is missing.
              const kids = result.rows
                .filter((r) => r.depth > 0)
                .map((r) => ({ ...r, depth: row.depth + r.depth }));
              if (kids.length === 0) return;
              setOutline((list) => {
                if (list === null) return list;
                const index = list.findIndex((r) => r.id === row.id && r.depth === row.depth);
                if (index < 0) return list;
                // A retry after a page change could duplicate the run.
                const already = list[index + 1];
                if (!row.partial && already !== undefined && already.depth === row.depth + 1) return list;
                let end = index + 1;
                while (end < list.length && list[end].depth > row.depth) end++;
                return list.slice(0, index).concat({ ...list[index], partial: false }, kids, list.slice(end));
              });
            })
            .finally(() => {
              inflightRef.current.delete(row.id);
            });
        },
        [expanded, fileKey, outline],
      );

      /** Switch the open page. */
      const selectPage = React.useCallback(
        (page) => {
          ++inspectRequestRef.current;
          setInspected(null);
          setInspecting(false);
          setPageId(page.id);
          setOutline(null);
          const first = page.frames[0];
          if (first !== undefined && fileKey.length > 0) {
            setNodeId(first.id);
            void show(fileKey, first.id);
          }
        },
        [fileKey, show],
      );

      /**
       * The zoom actually in effect.
       *
       * `zoom === null` means "fit", which is resolved from the page bounds and
       * size and the viewport box. Computing it here rather than storing it keeps
       * a window resize free: the next render recomputes the fit.
       *
       * `viewportBox` is state rather than a ref read so that collapsing a panel
       * or resizing the window re-runs the fit; a ref read inside `useMemo` would
       * return the stale size and leave the artboard mis-scaled.
       */
      const [viewportBox, setViewportBox] = React.useState({ width: 0, height: 0 });
      React.useEffect(() => {
        const viewport = viewportRef.current;
        if (viewport === null) return undefined;
        const measure = () => {
          const box = viewport.getBoundingClientRect();
          setViewportBox((prev) =>
            Math.abs(prev.width - box.width) < 1 && Math.abs(prev.height - box.height) < 1
              ? prev
              : { width: box.width, height: box.height },
          );
        };
        measure();
        if (typeof ResizeObserver !== 'function') return undefined;
        const observer = new ResizeObserver(measure);
        observer.observe(viewport);
        return () => observer.disconnect();
      }, [leftOpen, rightOpen, frames === null]);

      const fitZoom = React.useMemo(() => {
        if (pageSize === null || viewportBox.width <= 0 || viewportBox.height <= 0) return 1;
        // A small margin keeps the page off the panel edges.
        const availableW = Math.max(80, viewportBox.width - 32);
        const availableH = Math.max(80, viewportBox.height - 32);
        const scale = Math.min(availableW / pageSize.width, availableH / pageSize.height);
        return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, scale));
      }, [pageSize, viewportBox]);

      /** The effective scale, whether fitted or explicit. */
      const effectiveZoom = zoom === null ? fitZoom : zoom;

      const locatePoint = React.useCallback((clientX, clientY) => {
        if (!pageBounds || !pageSize || !viewportRef.current) return null;
        const rect = viewportRef.current.getBoundingClientRect();
        return {
          x: pageBounds.x + ((clientX - rect.left - rect.width / 2 - panRef.current.x) /
            effectiveZoom / pageSize.width + 0.5) * pageBounds.width,
          y: pageBounds.y + ((clientY - rect.top - rect.height / 2 - panRef.current.y) /
            effectiveZoom / pageSize.height + 0.5) * pageBounds.height,
        };
      }, [pageBounds, pageSize, effectiveZoom]);

      const rootAt = React.useCallback((point) => [...(outline ?? [])].reverse().find((r) => {
        const b = r.renderBounds ?? r.bounds;
        return r.depth === 1 && r.visible && b && point.x >= b.x && point.y >= b.y &&
          point.x <= b.x + b.width && point.y <= b.y + b.height;
      }), [outline]);

      const clearHover = React.useCallback(() => {
        ++hoverRequestRef.current;
        pointerRef.current = null;
        if (hoverTimerRef.current !== null) clearTimeout(hoverTimerRef.current);
        hoverTimerRef.current = null;
        setHovered(null);
      }, []);

      const hoverAt = React.useCallback(async (clientX, clientY) => {
        const point = locatePoint(clientX, clientY);
        if (!point || draggingRef.current) return;
        const request = ++hoverRequestRef.current;
        const root = rootAt(point);
        if (!root) { setHovered(null); return; }
        const maps = hitMapsRef.current;
        let cached = maps.get(root.id);
        if (!cached || Date.now() - cached.at >= 60000) {
          // Give immediate top-level feedback while loading the detailed index.
          setHovered({ row: root });
          const result = await call('hitMap', { fileKey, nodeId: root.id });
          if (!result.ok || maps !== hitMapsRef.current) return;
          cached = { at: Date.now(), rows: result.rows };
          maps.set(root.id, cached);
          while (maps.size > 8) maps.delete(maps.keys().next().value);
          if (request !== hoverRequestRef.current) return;
        }
        const contains = (b) => b && point.x >= b.x && point.y >= b.y &&
          point.x <= b.x + b.width && point.y <= b.y + b.height;
        const ancestors = [];
        let hit = null;
        for (const row of cached.rows) {
          ancestors.length = row.depth;
          const allowed = ancestors.every(Boolean) && row.visible;
          const inside = contains(row.bounds);
          ancestors[row.depth] = allowed && (!row.clipsContent || inside);
          if (allowed && inside) hit = row;
        }
        setHovered(hit ? { row: hit } : null);
      }, [fileKey, locatePoint, rootAt]);

      const onPointerMove = React.useCallback((event) => {
        if (draggingRef.current) return;
        pointerRef.current = { x: event.clientX, y: event.clientY };
        // Throttle local checks; uncached subtrees share one in-flight read.
        if (hoverTimerRef.current !== null) return;
        hoverTimerRef.current = setTimeout(() => {
          hoverTimerRef.current = null;
          const point = pointerRef.current;
          if (point) void hoverAt(point.x, point.y);
        }, 32);
      }, [hoverAt]);

      React.useEffect(() => { clearHover(); }, [pan, effectiveZoom, viewportBox, clearHover]);

      const pickAt = React.useCallback(async (clientX, clientY) => {
        const point = locatePoint(clientX, clientY);
        if (!point) return;
        const root = rootAt(point);
        clearHover();
        const request = ++inspectRequestRef.current;
        if (!root) {
          setNodeId(''); setInspected(null); setSelectionBounds(null); setInspecting(false);
          return;
        }
        setInspecting(true);
        setRightOpen(true);
        setInspected(null);
        setSelectionBounds(null);
        const result = await call('pickNode', { fileKey, nodeId: root.id, point });
        if (request !== inspectRequestRef.current) return;
        setInspecting(false);
        if (!result.ok) { setError(describeFailure(result)); return; }
        setNodeId(result.node?.id ?? '');
        setInspected(result.node);
        setSelectionBounds(result.path.at(-1)?.bounds ?? null);
        const path = result.path.map((r, i) => ({ ...r, depth: root.depth + i }));
        setExpanded((prev) => ({ ...prev, ...Object.fromEntries(path.map((r) => [r.id, true])) }));
        setOutline((prev) => {
          const rows = (prev ?? []).map((r) => path.some((p) => p.id === r.id) ? { ...r, partial: true } : r);
          for (let i = 1; i < path.length; i++) {
            if (rows.some((r) => r.id === path[i].id)) continue;
            const parent = rows.findIndex((r) => r.id === path[i - 1].id);
            let at = parent + 1;
            while (at < rows.length && rows[at].depth > path[i - 1].depth) at++;
            rows.splice(at, 0, { ...path[i], partial: true });
          }
          return rows;
        });
      }, [fileKey, locatePoint, rootAt, clearHover]);

      const canvasBoxStyle = (bounds) => ({
        position: 'absolute', pointerEvents: 'none', boxSizing: 'border-box',
        left: ((bounds.x - pageBounds.x) / pageBounds.width - 0.5) * pageSize.width * effectiveZoom,
        top: ((bounds.y - pageBounds.y) / pageBounds.height - 0.5) * pageSize.height * effectiveZoom,
        width: bounds.width / pageBounds.width * pageSize.width * effectiveZoom,
        height: bounds.height / pageBounds.height * pageSize.height * effectiveZoom,
      });

      /**
       * Recentre the artboard in the viewport.
       *
       * `pan` is the offset of the artboard's centre from the viewport's centre,
       * so a fresh view is `{0,0}` and "fit" always lands centred regardless of
       * panel widths.
       */
      const centerView = React.useCallback(() => {
        setPan({ x: 0, y: 0 });
        panRef.current = { x: 0, y: 0 };
      }, []);

      /**
       * Zoom around a point in the viewport.
       *
       * The image centre is drawn at `viewportCentre + pan`, so a point at
       * image offset `i` lands at `centre + pan + i * zoom`. Holding that screen
       * point still while `zoom` becomes `next` means solving for the new pan:
       *
       *     px = cx + pan' + ((px - cx - pan) / zoom) * next
       *   => pan' = pan * ratio + (px - cx) * (1 - ratio)
       *
       * Note the `(1 - ratio)` sign: the cursor offset shrinks by the amount the
       * scale grew, which is what keeps the anchor fixed. Working on `pan`
       * rather than a scroll position is also what makes the canvas infinite 闁?      * there is no content box to clamp against.
       * @param {number} next - the target scale.
       * @param {number} px - anchor X in viewport coordinates.
       * @param {number} py - anchor Y in viewport coordinates.
       */
      const zoomAround = React.useCallback(
        (next, px, py) => {
          const viewport = viewportRef.current;
          if (viewport === null) return;
          const box = viewport.getBoundingClientRect();
          const base = zoomRef.current === null ? fitZoom : zoomRef.current;
          if (next === base) return;
          const ratio = next / base;
          const current = panRef.current;
          const nextPan = {
            x: current.x * ratio + (px - box.width / 2) * (1 - ratio),
            y: current.y * ratio + (py - box.height / 2) * (1 - ratio),
          };
          zoomRef.current = next;
          panRef.current = nextPan;
          setZoom(next);
          setPan(nextPan);
        },
        [fitZoom],
      );

      /**
       * Wheel: Ctrl/Cmd zooms around the cursor, a plain wheel pans.
       *
       * A design tool pans on the wheel and zooms on the modifier, which is the
       * gesture people already have in their hands. Without the modifier the
       * wheel scrolls the plane, so a trackpad's two-finger drag works too.
       * @param {object} event - the wheel event.
       */
      const onWheel = React.useCallback(
        (event) => {
          const viewport = event.currentTarget;
          const rect = viewport.getBoundingClientRect();
          const px = event.clientX - rect.left;
          const py = event.clientY - rect.top;

          if (event.ctrlKey === true || event.metaKey === true) {
            event.preventDefault();
            const base = zoomRef.current === null ? fitZoom : zoomRef.current;
            // A multiplicative step keeps each notch feeling equal at any scale.
            const factor = event.deltaY < 0 ? 1.12 : 1 / 1.12;
            const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, base * factor));
            zoomAround(next, px, py);
            return;
          }

          // Plain wheel pans. `preventDefault` stops the page from scrolling
          // behind the canvas, which would move the whole panel instead.
          event.preventDefault();
          const current = panRef.current;
          const nextPan = { x: current.x - event.deltaX, y: current.y - event.deltaY };
          panRef.current = nextPan;
          setPan(nextPan);
        },
        [fitZoom, zoomAround],
      );

      /** Reset to the fitted, centred view. */
      const fitToViewport = React.useCallback(() => {
        zoomRef.current = null;
        setZoom(null);
        centerView();
      }, [centerView]);

      /**
       * Begin a drag pan.
       *
       * Pointer Events with `setPointerCapture` keep the gesture alive when the
       * cursor leaves the viewport mid-drag, which a `mousemove` on the element
       * would not. The listeners live on `window` only for the duration of the
       * gesture so no handler leaks.
       * @param {object} event - the pointerdown event.
       */
      const onPointerDown = React.useCallback((event) => {
        // Primary button only; middle/right stay available to the browser.
        if (event.button !== 0) return;
        clearHover();
        event.preventDefault();
        const start = { x: event.clientX, y: event.clientY, pan: panRef.current };
        let moved = false;
        draggingRef.current = true;
        setDragging(true);

        const move = (moveEvent) => {
          if (!moved && Math.hypot(moveEvent.clientX - start.x, moveEvent.clientY - start.y) < 4) return;
          moved = true;
          const nextPan = {
            x: start.pan.x + (moveEvent.clientX - start.x),
            y: start.pan.y + (moveEvent.clientY - start.y),
          };
          panRef.current = nextPan;
          setPan(nextPan);
        };
        const end = (upEvent) => {
          draggingRef.current = false;
          setDragging(false);
          window.removeEventListener('pointermove', move);
          window.removeEventListener('pointerup', end);
          window.removeEventListener('pointercancel', end);
          if (upEvent?.type === 'pointerup' && !moved) void pickAt(upEvent.clientX, upEvent.clientY);
        };
        window.addEventListener('pointermove', move);
        window.addEventListener('pointerup', end);
        window.addEventListener('pointercancel', end);
        dragCleanupRef.current = end;
      }, [pickAt, clearHover]);

      // A gesture interrupted by unmount must not leave listeners behind.
      React.useEffect(
        () => () => {
          ++fileRequestRef.current;
          ++inspectRequestRef.current;
          ++pageRequestRef.current;
          ++hoverRequestRef.current;
          if (hoverTimerRef.current !== null) clearTimeout(hoverTimerRef.current);
          if (dragCleanupRef.current !== null) {
            dragCleanupRef.current();
            dragCleanupRef.current = null;
          }
        },
        [],
      );

      // Visible outline rows: a row is shown when every ancestor is expanded.
      const visibleRows = React.useMemo(() => {
        if (outline === null) return [];
        const visible = [];
        // One slot per depth, holding whether that ancestor is open.
        const openAt = [];
        for (const row of outline) {
          openAt.length = row.depth;
          const blocked = openAt.some((open) => open !== true);
          if (!blocked) visible.push(row);
          openAt[row.depth] = expanded[row.id] === true;
        }
        return visible;
      }, [outline, expanded]);

      const panelHead = {
        display: 'flex',
        alignItems: 'center',
        gap: 6,
        padding: '0 12px',
        height: 34,
        flex: '0 0 auto',
        borderBottom: BORDER,
        fontSize: 11,
        fontWeight: 600,
        letterSpacing: '.04em',
        textTransform: 'uppercase',
        opacity: 0.62,
      };

      // ---------------------------------------------------------- no file yet
      if (frames === null) {
        return h(
          'div',
          {
            style: {
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              height: '100%',
              gap: 14,
              padding: 40,
              color: 'var(--dsw-alias-text-primary, inherit)',
              font: 'inherit',
            },
          },
          h('div', { style: { fontSize: 15, fontWeight: 600 } }, 'Figma'),
          h(
            'div',
            { style: { fontSize: 12, opacity: 0.6, textAlign: 'center', maxWidth: 380, lineHeight: 1.7 } },
            'Open a Figma file to browse its pages, layers and properties, then review changes before they are applied.',
          ),
          h(
            'div',
            { style: { display: 'flex', gap: 8, width: '100%', maxWidth: 460 } },
            h('input', {
              style: {
                flex: 1,
                minWidth: 0,
                padding: '7px 11px',
                fontSize: 12.5,
                borderRadius: 7,
                outline: 'none',
                color: 'inherit',
                background: SURFACE,
                border: '1px solid var(--dsw-alias-border-subtle, rgba(127,127,127,0.25))',
              },
              placeholder: 'Paste a figma.com link or file key',
              defaultValue: '',
              onKeyDown: (event) => {
                if (event.key === 'Enter') void loadFile(event.currentTarget.value);
              },
            }),
            h(
              'button',
              {
                type: 'button',
                disabled: busy,
                onClick: (event) => void loadFile(event.currentTarget.parentElement.querySelector('input').value),
                style: {
                  padding: '7px 16px',
                  fontSize: 12.5,
                  fontWeight: 500,
                  borderRadius: 7,
                  cursor: busy ? 'default' : 'pointer',
                  border: `1px solid ${ACCENT}`,
                  background: ACCENT,
                  color: '#fff',
                },
              },
              busy ? stage || 'Loading\u2026' : 'Open',
            ),
          ),
          error !== null
            ? h('div', { style: { fontSize: 11.5, opacity: 0.75, color: '#c34747' } }, error)
            : null,
        );
      }

      // ------------------------------------------------------------ workbench
      return h(
        'div',
        {
          style: {
            display: 'flex',
            flexDirection: 'column',
            height: '100%',
            minHeight: 0,
            color: 'var(--dsw-alias-text-primary, inherit)',
            font: 'inherit',
            background: 'var(--dsw-alias-bg-primary, inherit)',
          },
        },

        // ---- top bar: page name, selected node, actions
        h(
          'div',
          {
            style: {
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              padding: '0 10px',
              height: 42,
              flex: '0 0 auto',
              borderBottom: BORDER,
            },
          },
          h(
            'span',
            {
              style: {
                fontSize: 12.5,
                fontWeight: 600,
                maxWidth: 240,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              },
            },
            activePage !== null && activePage.name.length > 0 ? activePage.name : 'Figma file',
          ),
          h('span', { style: { fontSize: 11, opacity: 0.45 } }, '/'),
          h(
            'span',
            {
              style: {
                ...mono,
                fontSize: 11,
                opacity: 0.7,
                maxWidth: 200,
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              },
            },
            nodeId.length > 0 ? nodeId : '\u2014',
          ),
          h('span', { style: { flex: 1 } }),
          linkOpen
            ? h('input', {
                style: {
                  width: 250,
                  padding: '4px 8px',
                  fontSize: 11.5,
                  borderRadius: 6,
                  outline: 'none',
                  color: 'inherit',
                  background: SURFACE,
                  border: '1px solid var(--dsw-alias-border-subtle, rgba(127,127,127,0.25))',
                },
                placeholder: 'figma.com link or file key',
                defaultValue: '',
                onKeyDown: (event) => {
                  if (event.key === 'Enter') {
                    void loadFile(event.currentTarget.value);
                    setLinkOpen(false);
                  }
                },
              })
            : null,
          h(
            'button',
            {
              type: 'button',
              onClick: () => setLinkOpen((prev) => !prev),
              title: 'Open another file',
              style: smallButton,
            },
            'Open\u2026',
          ),
          h(
            'button',
            {
              type: 'button',
              disabled: saving,
              onClick: () => void undoEdit(),
              title: 'Undo the last property edit',
              style: smallButton,
            },
            'Undo',
          ),
          h(
            'button',
            {
              type: 'button',
              disabled: busy || fileKey.length === 0,
              onClick: () => { void show(fileKey, nodeId); refreshCanvas(); },
              title: 'Refresh canvas, layers and selected properties',
              style: smallButton,
            },
            busy ? stage || 'Working\u2026' : 'Refresh',
          ),
        ),

        // ---- three columns, the outer two collapsible
        h(
          'div',
          { style: { flex: 1, minHeight: 0, display: 'flex' } },

          // Left: pages + layers. Collapses to a 34px rail so the canvas can
          // take the width without losing the way back.
          leftOpen
            ? h(
                'div',
                {
                  style: {
                    width: 232,
                    flex: '0 0 auto',
                    minHeight: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    borderRight: BORDER,
                  },
                },
                h(
                  'div',
                  { style: { ...panelHead, justifyContent: 'space-between' } },
                  h('span', null, 'Pages'),
                  h(
                    'button',
                    {
                      type: 'button',
                      onClick: () => setLeftOpen(false),
                      title: 'Collapse panels',
                      style: {
                        border: 'none',
                        background: 'transparent',
                        color: 'inherit',
                        cursor: 'pointer',
                        fontSize: 12,
                        lineHeight: 1,
                        padding: '0 2px',
                        opacity: 0.7,
                      },
                    },
                    '\u00ab',
                  ),
                ),
                h(
                  'div',
                  { style: { flex: '0 0 auto', maxHeight: 128, overflowY: 'auto', padding: '4px 0' } },
                  pages.map((page) =>
                    h(
                      'div',
                      {
                        key: page.id,
                        onClick: () => selectPage(page),
                        style: {
                          padding: '4px 12px',
                          fontSize: 11.5,
                          cursor: 'pointer',
                          borderRadius: 4,
                          margin: '0 4px',
                          background: page.id === pageId ? ACCENT : 'transparent',
                          color: page.id === pageId ? '#fff' : 'inherit',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        },
                        title: page.name,
                      },
                      page.name.length > 0 ? page.name : page.id,
                    ),
                  ),
                ),
                h(
                  'div',
                  { style: { ...panelHead, borderTop: BORDER, justifyContent: 'space-between' } },
                  h('span', null, 'Layers'),
                  outlineBusy ? h('span', { style: { fontSize: 10, opacity: 0.5 } }, '\u2026') : null,
                ),
                h(
                  'div',
                  { style: { flex: 1, minHeight: 0, overflowY: 'auto', padding: '4px 0 12px' } },
                  visibleRows.length > 0
                    ? visibleRows.map((row) =>
                        h(LayerRow, {
                          key: `${row.id}-${String(row.depth)}`,
                          row,
                          active: row.id === nodeId,
                          expanded: expanded[row.id] === true,
                          onSelect: selectNode,
                          onToggle: toggleRow,
                        }),
                      )
                    : h(
                        'div',
                        { style: { padding: '10px 14px', fontSize: 11, opacity: 0.5, lineHeight: 1.6 } },
                        outlineBusy ? 'Reading layers\u2026' : 'No layers on this page.',
                      ),
                ),
              )
            : h(
                'div',
                {
                  style: {
                    width: 34,
                    flex: '0 0 auto',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    paddingTop: 8,
                    borderRight: BORDER,
                  },
                },
                h(
                  'button',
                  {
                    type: 'button',
                    onClick: () => setLeftOpen(true),
                    title: 'Show pages and layers',
                    style: {
                      border: 'none',
                      background: 'transparent',
                      color: 'inherit',
                      cursor: 'pointer',
                      fontSize: 12,
                      padding: 4,
                      opacity: 0.7,
                    },
                  },
                  '\u00bb',
                ),
              ),

          // Middle: infinite canvas
          h(
            'div',
            { style: { flex: 1, minWidth: 0, minHeight: 0, display: 'flex', flexDirection: 'column' } },
            h(
              'div',
              {
                style: {
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '0 12px',
                  height: 32,
                  flex: '0 0 auto',
                  borderBottom: BORDER,
                  fontSize: 11,
                },
              },
              h('span', { style: { opacity: 0.55 } }, `${String(frames.length)} frames`),
              h('span', { style: { flex: 1 } }),
              error !== null
                ? h(
                    'span',
                    {
                      style: {
                        color: '#c34747',
                        maxWidth: 320,
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      },
                    },
                    error,
                  )
                : null,
              h(
                'button',
                {
                  type: 'button',
                  onClick: () => zoomAround(effectiveZoom * 1.2, (viewportRef.current?.clientWidth ?? 0) / 2, (viewportRef.current?.clientHeight ?? 0) / 2),
                  disabled: frames === null,
                  title: 'Zoom in',
                  style: smallButton,
                },
                '+',
              ),
              h(
                'button',
                {
                  type: 'button',
                  onClick: () => zoomAround(effectiveZoom / 1.2, (viewportRef.current?.clientWidth ?? 0) / 2, (viewportRef.current?.clientHeight ?? 0) / 2),
                  disabled: frames === null,
                  title: 'Zoom out',
                  style: smallButton,
                },
                '\u2212',
              ),
              h(
                'button',
                { type: 'button', onClick: fitToViewport, disabled: frames === null, style: smallButton },
                'Fit',
              ),
              h(
                'span',
                { style: { ...mono, opacity: 0.6, minWidth: 42, textAlign: 'right' } },
                `${String(Math.round(effectiveZoom * 100))}%`,
              ),
            ),
            // The viewport clips; the plane inside is translated by `pan`. There
            // is no scroll container and no content box, so the canvas is
            // unbounded in every direction.
            h(
              'div',
              {
                ref: viewportRef,
                onWheel,
                onPointerDown,
                onPointerMove,
                onPointerLeave: clearHover,
                style: {
                  flex: 1,
                  minHeight: 0,
                  position: 'relative',
                  overflow: 'hidden',
                  background: SURFACE,
                  cursor: frames === null ? 'default' : dragging ? 'grabbing' : hovered ? 'default' : 'grab',
                  userSelect: dragging ? 'none' : 'auto',
                  // A dot grid that stays put while the artboard moves: it reads
                  // as an infinite surface rather than an empty box.
                  backgroundImage:
                    'radial-gradient(circle, var(--dsw-alias-border-subtle, rgba(127,127,127,0.28)) 1px, transparent 1px)',
                  backgroundSize: '16px 16px',
                },
              },
              h(
                'div',
                {
                  ref: planeRef,
                  style: {
                    position: 'absolute',
                    left: '50%',
                    top: '50%',
                    transform: `translate(-50%, -50%) translate(${String(Math.round(pan.x))}px, ${String(Math.round(pan.y))}px)`,
                    // The plane is zero-sized and its content is centred on it,
                    // so nothing here depends on the image's dimensions.
                    width: 0,
                    height: 0,
                    willChange: 'transform',
                  },
                },
                // The page rendered as one image. Figma's own renderer places
                // every frame, so this needs no per-frame positioning and cannot
                // drift: the canvas is the bitmap.
                pageImage !== null
                  ? h('img', {
                      src: pageImage,
                      alt: 'page',
                      draggable: false,
                      onDragStart: (event) => event.preventDefault(),
                      onError: () => setError('The vector preview could not be loaded. Use Refresh to retry.'),
                      onLoad: (event) => {
                        const node = event.currentTarget;
                        if (node.naturalWidth > 0) {
                          setPageSize({ width: node.naturalWidth, height: node.naturalHeight });
                        }
                      },
                      style: {
                        position: 'absolute',
                        left: '50%',
                        top: '50%',
                        transform: 'translate(-50%, -50%)',
                        width: pageSize === null ? 'auto' : `${String(Math.round(pageSize.width * effectiveZoom))}px`,
                        height: pageSize === null ? 'auto' : `${String(Math.round(pageSize.height * effectiveZoom))}px`,
                        maxWidth: 'none',
                        maxHeight: 'none',
                        display: 'block',
                        imageRendering: 'auto',
                        pointerEvents: 'none',
                      },
                    })
                  : h(
                      'div',
                      {
                        style: {
                          position: 'absolute',
                          left: '50%',
                          top: '50%',
                          transform: 'translate(-50%, -50%)',
                          fontSize: 11.5,
                          opacity: 0.5,
                          whiteSpace: 'nowrap',
                        },
                      },
                      busy ? stage || 'Working\u2026' : pageBusy ? 'Rendering page\u2026' : 'Open a page to render it.',
                    ),
                selectionBounds && pageBounds && pageSize && pageImage ? h('div', {
                  style: {
                    ...canvasBoxStyle(selectionBounds),
                    border: `1px solid ${ACCENT}`,
                  },
                },
                  [0, 1, 2, 3].map((corner) => h('span', { key: corner, style: {
                    position: 'absolute', width: 5, height: 5, background: '#fff', border: `1px solid ${ACCENT}`,
                    left: corner % 2 ? '100%' : 0, top: corner > 1 ? '100%' : 0,
                    transform: 'translate(-50%, -50%)',
                  } })),
                ) : null,
                hovered?.row.bounds && pageBounds && pageSize && pageImage ? h('div', {
                  style: { ...canvasBoxStyle(hovered.row.bounds), border: '1px solid #8b5cf6' },
                }) : null,
              ),
              hovered && pageImage && pointerRef.current ? h('div', {
                role: 'tooltip',
                style: {
                  position: 'absolute', pointerEvents: 'none', zIndex: 3,
                  left: Math.max(8, Math.min(viewportBox.width - 264,
                    pointerRef.current.x - (viewportRef.current?.getBoundingClientRect().left ?? 0) + 16)),
                  top: Math.max(8, Math.min(viewportBox.height - 86,
                    pointerRef.current.y - (viewportRef.current?.getBoundingClientRect().top ?? 0) + 20)),
                  width: 240, padding: '10px 12px', borderRadius: 8,
                  background: 'var(--dsw-alias-bg-primary, #fff)', color: 'var(--dsw-alias-text-primary, #202124)',
                  border: BORDER, boxShadow: '0 4px 18px rgba(0,0,0,0.12)',
                  fontSize: 11, lineHeight: 1.7,
                },
              },
                h('div', { style: { fontWeight: 600, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' } }, hovered.row.name),
                h('div', { style: { opacity: 0.65 } },
                  `${hovered.row.type} · ${Math.round(hovered.row.bounds?.width ?? 0)} × ${Math.round(hovered.row.bounds?.height ?? 0)} px`),
                h('div', { style: { opacity: 0.5, fontSize: 10 } }, '点击查看详细属性'),
              ) : null,
            ),
          ),

          // Right: inspector. Collapses the same way as the left column.
          rightOpen
            ? h(
                'div',
                {
                  style: {
                    width: 292,
                    flex: '0 0 auto',
                    minHeight: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    borderLeft: BORDER,
                  },
                },
                h(
                  'div',
                  { style: { ...panelHead, justifyContent: 'space-between' } },
                  h('span', null, '检查属性'),
                  h(
                    'button',
                    {
                      type: 'button',
                      onClick: () => setRightOpen(false),
                      title: 'Collapse panels',
                      style: {
                        border: 'none',
                        background: 'transparent',
                        color: 'inherit',
                        cursor: 'pointer',
                        fontSize: 12,
                        lineHeight: 1,
                        padding: '0 2px',
                        opacity: 0.7,
                      },
                    },
                    '\u00bb',
                  ),
                ),
                h(
                  'div',
                  { style: { flex: 1, minHeight: 0, overflow: 'hidden' } },
                  h(InspectorPanel, { node: inspected, busy: inspecting, onCommit: commitEdit, saving }),
                ),
              )
            : h(
                'div',
                {
                  style: {
                    width: 34,
                    flex: '0 0 auto',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    paddingTop: 8,
                    borderLeft: BORDER,
                  },
                },
                h(
                  'button',
                  {
                    type: 'button',
                    onClick: () => setRightOpen(true),
                    title: 'Show properties',
                    style: {
                      border: 'none',
                      background: 'transparent',
                      color: 'inherit',
                      cursor: 'pointer',
                      fontSize: 12,
                      padding: 4,
                      opacity: 0.7,
                    },
                  },
                  '\u00ab',
                ),
              ),
        ),
      );
    }

    return {
      inject: ['slots', 'sidebarRightTabs', 'layout'],
      apply(ctx) {
        ctx.effect(
          () =>
            ctx.sidebarRightTabs.register({
              id: TAB_ID,
              kind: TAB_KIND,
              title: () => 'Figma',
              // The guide is the `+` menu in the tab strip. A type that omits
              // `guide` has no entry there, which leaves the panel unreachable
              // except through a link 闁?so this entry is the panel's front door.
              guide: [
                {
                  id: 'open',
                  order: 40,
                  title: () => 'Figma',
                  description: () => 'Browse projects and frames, then approve changes',
                },
              ],
            }),
          'figma-workbench: tab type',
        );

        ctx.effect(
          () =>
            ctx.slots.inject('sidebar.right.pane.tab', () =>
              ctx.slots.register({ name: 'sidebar.right.pane.tab', key: TAB_ID }, FigmaPane),
            ),
          'figma-workbench: tab body',
        );

        // The workbench lives in the frame's `main` seat, the one the
        // Conversation normally fills, so a design is browsed at real size
        // instead of inside the narrow right column.
        ctx.effect(
          () =>
            ctx.slots.inject('main', () =>
              ctx.slots.register({ name: 'main', key: STAGE_KEY }, (props) => h(FigmaWorkbench, { ...props, layout: ctx.layout })),
            ),
          'figma-workbench: design stage',
        );

        // A `main` seat is reached through a sidebar entry: the sidebar lists
        // `sidebar.panellist` registrations and calls `ctx.layout.selectPanel(id)`
        // with that entry's id, so the workbench needs this row to be reachable.
        // The component argument draws the rail icon, and `label` is a function
        // so the rail re-reads it when the language changes.
        ctx.effect(
          () =>
            ctx.slots.inject('sidebar.panellist', () =>
              ctx.slots.register(
                { name: 'sidebar.panellist', id: STAGE_KEY, order: 50, label: () => 'Figma' },
                FigmaRailIcon,
              ),
            ),
          'figma-workbench: sidebar entry',
        );
      },
    };
  },
});
