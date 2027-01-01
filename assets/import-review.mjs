// A picture provides piece placement. Keep move history separate from what is visible.
const homes = {
  K: ['e1', 'wK', 'h1', 'wR'],
  Q: ['e1', 'wK', 'a1', 'wR'],
  k: ['e8', 'bK', 'h8', 'bR'],
  q: ['e8', 'bK', 'a8', 'bR'],
}

export function possibleRights(board, last) {
  return Object.keys(homes).filter((right) => {
    const [king, kingPiece, rook, rookPiece] = homes[right]
    return board[king] === kingPiece && board[rook] === rookPiece && last?.to !== king && last?.to !== rook
  })
}

// The upstream detector validates marked moves against chess.js. Recheck the
// direction, the moved pawn and both empty squares after any manual changes.
export function doublePush(position, last) {
  if (!last || last.provisional || last.turn !== position.turn || position.halfmove !== 0) return '-'
  const { from, to } = last
  const [start, middle, end, pawn] = last.turn === 'w' ? ['7', '6', '5', 'bP'] : ['2', '3', '4', 'wP']
  const square = from[0] + middle
  return from[1] === start &&
    to === from[0] + end &&
    position.board[to] === pawn &&
    !position.board[from] &&
    !position.board[square]
    ? square
    : '-'
}

export function changeTurn(position, turn) {
  return position.turn === turn ? position : { ...position, turn, enPassant: '-' }
}

export function correctPosition(position, previous) {
  const available = possibleRights(position.board)
  const ep = previous.enPassant
  const file = ep[0]
  const keep =
    ep !== '-' &&
    (ep[1] === '6' ? ['5', '6', '7'] : ['2', '3', '4']).every(
      (rank) => previous.board[file + rank] === position.board[file + rank],
    )
  return {
    ...position,
    turn: previous.turn,
    castling: previous.castling.filter((right) => available.includes(right)),
    enPassant: keep ? ep : '-',
  }
}

// Only a suggestion for unlabeled diagrams. Require both kings and both
// armies to agree. The user still has to choose the image orientation.
export function suggestBottom(fields) {
  for (const bottom of ['w', 'b']) {
    if (
      ['w', 'b'].every((side) => {
        const army = fields.flatMap(({ piece, confidence }, i) =>
          piece?.[0] === side && confidence >= 0.8
            ? [{ kind: piece[1], row: side === bottom ? 7 - Math.floor(i / 8) : Math.floor(i / 8) }]
            : [],
        )
        const kings = army.filter((p) => p.kind === 'K')
        return (
          kings.length === 1 &&
          kings[0].row <= 2 &&
          army.length >= 6 &&
          army.filter((p) => p.kind === 'P').length >= 3 &&
          army.reduce((sum, p) => sum + p.row, 0) / army.length < 3
        )
      })
    )
      return bottom
  }
  return null
}

export function materialConflicts(board) {
  return ['w', 'b'].flatMap((color) => {
    const army = Object.keys(board).filter((sq) => board[sq]?.[0] === color)
    const of = (kind) => army.filter((sq) => board[sq][1] === kind)
    if (of('P').length > 8) return of('P')
    if (army.length > 16) return army
    if (of('K').length > 1) return of('K')
    const bishops = [0, 1].map((i) => of('B').filter((sq) => (sq.charCodeAt(0) + Number(sq[1])) % 2 === i))
    const groups = [of('Q'), of('R'), of('N'), ...bishops]
    const extra = groups.map((set, i) => Math.max(0, set.length - [1, 2, 2, 1, 1][i]))
    return extra.reduce((a, b) => a + b, 0) + of('P').length > 8
      ? groups.flatMap((set, i) => (extra[i] ? set : []))
      : []
  })
}

// A soft edge changes only gradually across several pixels. Ignore empty
// squares, labels and the grid itself. This is a warning, never a rejection.
export function softImage({ image, fields }) {
  const { width, data } = image
  const step = width / 8
  const slopes = []
  for (const { index, prediction } of Object.values(fields)) {
    if (!prediction.piece) continue
    let low = 255,
      high = 0,
      edge = 0
    const base = step * (Math.floor(index / 8) * width + (index % 8))
    const margin = Math.round(0.15 * step)
    for (let y = margin; y < step - margin; y++)
      for (let x = margin; x < step - margin; x++) {
        const i = 3 * (base + y * width + x) + 1
        const value = data[i]
        low = Math.min(low, value)
        high = Math.max(high, value)
        edge = Math.max(edge, Math.abs(value - data[i + 3]), Math.abs(value - data[i + 3 * width]))
      }
    if (high - low >= 60) slopes.push(edge / (high - low))
  }
  return slopes.length >= 4 && slopes.sort((a, b) => a - b)[Math.floor(slopes.length / 2)] < 0.16
}

// These keys are also used verbatim by the offline browser audit.
export function reviewReasons({
  orientation,
  fields,
  clipped,
  boardWarning,
  blur,
  turn,
  rights,
  ep,
  errors,
  material,
}) {
  const flags = {
    orientation,
    pieces: fields.length,
    crop: clipped.length,
    blur,
    image: boardWarning,
    material: material.length,
    turn: !turn,
    castling: rights,
    enPassant: ep,
    invalid: errors.length,
  }
  return Object.keys(flags).filter((key) => flags[key])
}

function leaveReview(t) {
  return (
    !document.querySelector('.import-review[data-dirty="true"]') ||
    window.confirm(t('Eingaben verwerfen und Prüfung verlassen?', 'Discard changes and leave review?'))
  )
}

export function createImportTools({
  React,
  Board,
  Original,
  Piece,
  useLanguage,
  pieceName,
  flipImage,
  validate,
  fen,
  Chess,
  isValidLastMove,
  parseFen,
}) {
  const h = React.createElement
  const { useState } = React

  function confirmedMove(position, observation) {
    const hint = observation.turnHint
    if (!hint || hint.provisional || hint.turn !== position.turn) return null
    return isValidLastMove({ ...position, enPassant: '-' }, hint) ? hint : null
  }

  function fromImage(position, observation) {
    const ep = doublePush(position, observation.turnHint)
    if (ep === '-' || !confirmedMove(position, observation)) return position
    return { ...position, enPassant: ep }
  }

  // Without a marked last move, ask only about plausible *legal* captures.
  // Never infer that a plausible double push actually happened.
  function captureOptions(position) {
    if (!position.turn || position.halfmove !== 0 || validate(position).length) return []
    const white = position.turn === 'w'
    const result = []
    for (const file of 'abcdefgh') {
      const move = { from: file + (white ? '7' : '2'), to: file + (white ? '5' : '4'), turn: position.turn }
      const target = doublePush(position, move)
      if (target === '-' || !isValidLastMove({ ...position, enPassant: '-' }, move)) continue
      const candidate = { ...position, enPassant: target }
      if (
        !validate(candidate).length &&
        new Chess(fen(candidate)).moves({ verbose: true }).some((m) => m.to === target && m.isEnPassant())
      )
        result.push(target)
    }
    return result
  }

  function uncertainSquares(observation) {
    return Object.keys(observation.fields).filter((square) => observation.fields[square].prediction.uncertain)
  }

  function initial(draft) {
    const { observation, assumptions, editing } = draft
    const known = editing === 'FEN'
    const position = assumptions.turn ? changeTurn(draft.position, null) : draft.position
    return {
      position,
      observation,
      orientation: assumptions.orientation,
      history: known ? (assumptions.unknownRights ? 'unknown' : 'chosen') : null,
      capture: known ? (assumptions.unknownEp ? 'unknown' : position.enPassant) : null,
      explicitSide: !!editing,
      trustHint: !editing,
      reviewed: [],
      known,
      fields: known
        ? []
        : [...new Set([...materialConflicts(position.board), ...uncertainSquares(observation)])],
      clipped: known ? [] : (assumptions.partial?.clipped ?? []),
      blur: !known && softImage(observation),
      boardWarning: !known && (assumptions.board || observation.boardWarning),
    }
  }

  // Use this same decision for direct starts, questions, and the test log.
  function inspect(state) {
    const { position, observation, orientation, clipped, boardWarning, history, capture } = state
    const { board, turn, castling } = position
    const material = materialConflicts(board)
    const fields = state.fields.filter((sq) => !state.reviewed.includes(sq))
    const base = { ...position, enPassant: '-' }
    const last = state.trustHint && confirmedMove(base, observation)
    const rights = possibleRights(board, last)
    base.castling = rights.filter((r) => castling.includes(r))
    const marked = doublePush(base, last)
    const options = last && marked === '-' ? [] : captureOptions(base).filter((sq) => !last || sq === marked)
    const chosen = capture ?? (options.includes(marked) ? marked : null)
    const missingEp = options.length > 0 && !['unknown', '-', ...options].includes(chosen)
    const missingRights = rights.length > 0 && !history
    // Preserve a confirmed FEN double push even if no adjacent pawn can take.
    const target =
      options.includes(chosen) || (state.known && chosen === position.enPassant)
        ? chosen
        : capture === null
          ? marked
          : '-'
    const checked = { ...base, enPassant: target }
    const errors = validate(checked).filter((msg) => turn || msg !== 'Bitte die Seite am Zug bestätigen.')
    const reasons = reviewReasons({
      orientation,
      material,
      fields,
      clipped,
      boardWarning,
      blur: state.blur,
      turn,
      rights: missingRights,
      ep: missingEp,
      errors,
    })
    const canAccept =
      !orientation &&
      !!turn &&
      !missingRights &&
      !missingEp &&
      !errors.length &&
      !material.length &&
      !fields.length
    return { reasons, material, fields, last, rights, options, chosen, checked, errors, canAccept }
  }

  function needsReview(input) {
    return inspect(initial(input)).reasons.length > 0
  }

  function crop(image, index) {
    const width = image.width / 8,
      height = width
    const data = new Uint8Array(width * height * 3)
    for (let y = 0; y < height; y++) {
      const at = ((Math.floor(index / 8) * height + y) * image.width + (index % 8) * width) * 3
      data.set(image.data.subarray(at, at + width * 3), y * width * 3)
    }
    return { width, height, data }
  }

  function Review({ draft, onAccept, onCancel, onReplace }) {
    const t = useLanguage()
    const [state, set] = useState(() => initial(draft))
    const [past, save] = useState([])
    const [focus, select] = useState(null)
    const [compare, show] = useState(null)
    const [palette, expand] = useState(false)
    const [fenText, typeFen] = useState(null)
    const [error, fail] = useState(false)
    const input = React.useRef(null)
    const start = React.useMemo(() => inspect(initial(draft)).reasons, [draft])
    const status = React.useMemo(() => inspect(state), [state])
    const { position, observation, reviewed, orientation, history, capture } = state
    const { turn, board } = position
    const { reasons, material, fields, last, rights, options, chosen, checked, errors, canAccept } = status
    const index = (sq) => observation.fields[sq].index
    const all = Object.keys(observation.fields)
    const corrected = all.filter((sq) => (board[sq] ?? null) !== observation.fields[sq].prediction.piece)
    const selected = orientation ? null : (focus ?? fields[0])
    const image = React.useMemo(
      () => selected && crop(observation.image, index(selected)),
      [observation, selected],
    )
    const marks = material.length
      ? material
      : [...new Set([...fields, ...all.filter((sq) => state.clipped.includes(index(sq)))])]
    const panel = React.useRef(null)
    React.useLayoutEffect(() => {
      if (focus || palette) panel.current?.scrollIntoView({ block: 'nearest' })
    }, [focus, palette])
    const done = [...new Set([...reviewed, ...corrected])].filter((sq) => !marks.includes(sq))
    const risk = reasons.some((k) =>
      ['orientation', 'pieces', 'crop', 'blur', 'image', 'material'].includes(k),
    )
    const dirty = past.length > 0 || !!fenText
    const comparing = compare ?? (material.length > 0 || state.clipped.length > 0)
    const de = {
      K: t('Weiß kurz', 'White kingside'),
      Q: t('Weiß lang', 'White queenside'),
      k: t('Schwarz kurz', 'Black kingside'),
      q: t('Schwarz lang', 'Black queenside'),
    }
    const label = (piece) => (piece ? pieceName(piece, t) : t('Leer', 'Empty'))
    const bottom = (side) =>
      side === 'w' ? t('Weiß unten', 'White at bottom') : t('Schwarz unten', 'Black at bottom')
    const palettePieces = ['wK', 'wQ', 'wR', 'wB', 'wN', 'wP', 'bK', 'bQ', 'bR', 'bB', 'bN', 'bP']
    function commit(changes) {
      save([...past.slice(-79), state])
      set({ ...state, ...changes })
      select(null)
      expand(false)
    }
    function undo() {
      if (!past.length) return
      set(past.at(-1))
      save(past.slice(0, -1))
      select(null)
      expand(false)
    }
    function chooseOrientation(side) {
      if (side === observation.orientation) return commit({ orientation: false })
      const result = flipImage(observation, position, false)
      const mapped = Object.keys(result.observation.fields)
      const remap = (fields) =>
        fields.map((sq) => mapped.find((k) => result.observation.fields[k].index === index(sq)))
      commit({
        orientation: false,
        observation: result.observation,
        position: { ...result.next, turn: state.explicitSide ? turn : null },
        fields: remap(state.fields),
        reviewed: remap(reviewed),
        history: null,
        capture: null,
        known: false,
        trustHint: false,
      })
    }
    function chooseTurn(value) {
      if (turn === value) {
        if (!state.explicitSide) commit({ explicitSide: true })
        return
      }
      commit({
        position: changeTurn(checked, value),
        explicitSide: true,
        known: false,
        trustHint: false,
        history: last ? null : history,
        capture: null,
      })
    }
    function chooseRights(castling, value = 'chosen') {
      commit({ position: { ...position, castling }, history: value })
    }
    function edit(piece) {
      if (piece === (board[selected] ?? null)) return next()
      const updated = { ...board }
      if (piece) updated[selected] = piece
      else delete updated[selected]
      const changed = correctPosition({ ...position, board: updated }, position)
      if (!state.explicitSide) changed.turn = null
      const invalid = materialConflicts(updated)
      commit({
        position: { ...changed, enPassant: '-' },
        history: possibleRights(updated).join() === rights.join() ? history : null,
        trustHint: false,
        capture: null,
        known: false,
        fields: [...new Set([...state.fields, ...invalid])],
        reviewed: [...new Set([...reviewed, selected])],
      })
    }
    function next() {
      if (fields.includes(selected)) commit({ reviewed: [...reviewed, selected] })
      else {
        select(null)
        expand(false)
      }
    }
    function applyFen() {
      let parsed
      try {
        parsed = parseFen(fenText.trim())
      } catch {
        fail(true)
        return
      }
      commit({
        position: parsed,
        history: 'chosen',
        capture: parsed.enPassant,
        reviewed: [],
        fields: [],
        orientation: false,
        known: true,
        trustHint: false,
        explicitSide: true,
        clipped: [],
        blur: false,
        boardWarning: false,
      })
      fail(false)
      show(false)
      typeFen(null)
    }
    function submit() {
      if (!canAccept || fenText !== null) return
      onAccept({
        position: checked,
        observation,
        orientation: observation.orientation,
        analyze: true,
        automatic: true,
        confirmed: true,
        assumptions: {
          ...draft.assumptions,
          board: false,
          turn: false,
          orientation: false,
          partial: state.clipped.length ? draft.assumptions.partial : undefined,
          unknownRights: !!rights.length && history === 'unknown',
          unknownEp: !!options.length && capture === 'unknown',
        },
      })
    }
    function button(text, onClick, attrs = {}) {
      return h('button', { type: 'button', onClick, ...attrs }, text)
    }
    function choice(text, active, onClick, attrs) {
      return button(text, onClick, { 'aria-pressed': active, ...attrs })
    }

    function preview(side) {
      // Both candidate positions shown from White's perspective for comparison.
      const cells = Array.from({ length: 64 }, (_, i) => {
        const j = side === observation.orientation ? i : 63 - i
        const piece = board['abcdefgh'[j % 8] + (8 - Math.floor(j / 8))]
        return h('span', { key: i }, piece && h(Piece, { piece }))
      })
      return button(
        [h('span', { className: 'mini-board', 'aria-hidden': true, key: 'mini' }, ...cells), bottom(side)],
        () => chooseOrientation(side),
        { key: side, 'data-orientation': side, 'aria-label': bottom(side) },
      )
    }
    const askBottom =
      orientation &&
      h(
        'fieldset',
        null,
        h('legend', null, t('Welche Farbe ist unten?', 'Which color is at the bottom?')),
        h(
          'p',
          { className: 'field-note' },
          t(
            'Wähle die Unterkante im Bild. Beide Vorschauen zeigen die Stellung aus Sicht von Weiß.',
            'Choose the bottom of the image. Both previews show the position from White’s side.',
          ),
        ),
        h('div', { className: 'import-choices orientations' }, preview('w'), preview('b')),
      )

    function inspector() {
      const { prediction } = observation.fields[selected]
      const piece = board[selected]
      const number = state.fields.indexOf(selected)
      const alternatives = prediction.alternatives ?? [prediction.alternative?.piece ?? null]
      const other = piece && (piece[0] === 'w' ? 'b' : 'w') + piece[1]
      function option(value, quick) {
        const name = label(value)
        return button(value ? h(Piece, { piece: value }) : name, () => edit(value), {
          key: value ?? '-',
          title: name,
          'aria-label': name,
          'aria-pressed': (piece ?? null) === value,
          [quick ? 'data-alternative' : 'data-piece']: value ?? '-',
        })
      }
      return h(
        'div',
        { className: 'square-inspector', ref: panel, 'data-selected': selected },
        h(
          'div',
          { className: 'review-navigation', 'aria-live': 'polite' },
          h(
            'strong',
            null,
            selected +
              ' · ' +
              (number < 0
                ? t('Figur ändern', 'Edit piece')
                : t(
                    'Feld ' + (number + 1) + ' von ' + state.fields.length,
                    'Square ' + (number + 1) + ' of ' + state.fields.length,
                  )),
          ),
          button(fields.includes(selected) ? t('Weiter →', 'Next →') : t('Fertig', 'Done'), next, {
            'data-action': 'next',
          }),
        ),
        h(
          'div',
          { className: 'crop-row' },
          h(
            'figure',
            null,
            h(Original, { image, label: t('Originalfeld ', 'Original square ') + selected }),
            h('figcaption', null, t('Original', 'Original')),
          ),
          h(
            'div',
            null,
            h('strong', null, label(piece)),
            h('div', { className: 'field-note' }, t('Alternativen', 'Alternatives')),
            h('div', { className: 'alternatives' }, ...alternatives.map((p) => option(p, true))),
          ),
        ),
        h(
          'div',
          { className: 'import-choices' },
          other && button(t('Farbe wechseln', 'Switch color'), () => edit(other), { 'data-action': 'color' }),
          button(t('Alle Figuren', 'All pieces'), () => expand(!palette), {
            'aria-expanded': palette,
            'data-action': 'palette',
          }),
        ),
        palette &&
          h(
            'div',
            { className: 'review-pieces' },
            ...palettePieces.map((p) => option(p, false)),
            button(t('Feld leeren', 'Clear square'), () => edit(null), { 'data-piece': '-' }),
            button(t('Zurücksetzen', 'Reset square'), () => edit(prediction.piece)),
          ),
        fields.length > 1 &&
          h(
            'div',
            { className: 'review-progress' },
            h(
              'span',
              null,
              '✓ ' + reviewed.filter((sq) => state.fields.includes(sq)).length + ' / ' + state.fields.length,
            ),
            button(
              t('Alle Felder geprüft', 'All squares checked'),
              () => commit({ reviewed: state.fields }),
              { 'data-action': 'all-checked' },
            ),
          ),
      )
    }
    const original = h(
      'div',
      { className: 'marked-image' },
      h(Original, { image: observation.image, label: t('Originalbild', 'Original image') }),
      ...marks.map((sq) =>
        h(
          'span',
          {
            key: sq,
            style: { left: (index(sq) % 8) * 12.5 + '%', top: Math.floor(index(sq) / 8) * 12.5 + '%' },
          },
          '?',
        ),
      ),
    )
    const visual = h(
      'div',
      { className: 'import-visual' },
      h(
        'div',
        { className: comparing ? 'import-pair' : '' },
        comparing && h('figure', null, h('figcaption', null, t('Original', 'Original')), original),
        h(
          'figure',
          null,
          comparing && h('figcaption', null, t('Stellung', 'Position')),
          h(
            'div',
            { className: 'board-shell' },
            h(Board, {
              board,
              orientation: observation.orientation,
              selected,
              uncertain: marks,
              corrected: done,
              onSquare: orientation
                ? undefined
                : (sq) => {
                    select(sq)
                    expand(false)
                  },
            }),
          ),
        ),
      ),
      h(
        'div',
        { className: 'import-actions' },
        button(
          comparing ? t('Bild ausblenden', 'Hide image') : t('Bild vergleichen', 'Compare image'),
          () => show(!comparing),
          { 'data-action': 'compare' },
        ),
        button(
          bottom(observation.orientation) + (orientation ? ' ?' : ' ⇅'),
          () => commit({ orientation: true }),
          { disabled: orientation, 'data-action': 'rotate' },
        ),
      ),
    )
    const notice =
      risk &&
      h(
        'div',
        { role: 'status', className: 'import-risk', 'data-testid': 'import-risk' },
        orientation && h('strong', null, t('Ausrichtung unsicher', 'Uncertain orientation')),
        material.length > 0 &&
          h(
            'strong',
            null,
            material.filter((sq) => board[sq][1] === 'P').length > 8
              ? t(
                  'Zu viele Bauern einer Farbe. Die Symbole sehen gleich aus. Prüfe die markierten Bauern oder nutze die FEN.',
                  'Too many pawns of one color. The symbols look alike. Check the marked pawns or use a FEN.',
                )
              : t(
                  'Unmögliche Figurenanzahl. Prüfe die markierten Felder.',
                  'Impossible piece count. Check the marked squares.',
                ),
          ),
        state.clipped.length > 0 &&
          h(
            'strong',
            null,
            t(
              'Brett abgeschnitten. Verdeckte Felder können leer erscheinen.',
              'Cropped board. Hidden squares may look empty.',
            ),
          ),
        state.blur &&
          h(
            'span',
            null,
            t(
              'Bild wirkt unscharf. Prüfe die Figuren oder wähle ein schärferes Bild.',
              'The image looks blurry. Check the pieces or choose a sharper image.',
            ),
          ),
        !orientation &&
          !material.length &&
          !state.clipped.length &&
          (!state.blur || !!fields.length) &&
          h(
            'span',
            null,
            fields.length
              ? t('Figuren prüfen', 'Check pieces') + ' · ' + fields.join(', ')
              : t(
                  'Brett oder Figuren nicht eindeutig. Vergleiche das Original.',
                  'Unclear board or pieces. Compare the original.',
                ),
          ),
      )
    const side = h(
      'fieldset',
      null,
      h('legend', null, t('Wer ist am Zug?', 'Who moves next?')),
      h(
        'div',
        { className: 'import-choices' },
        choice(t('Weiß am Zug', 'White to move'), turn === 'w', () => chooseTurn('w'), { 'data-side': 'w' }),
        choice(t('Schwarz am Zug', 'Black to move'), turn === 'b', () => chooseTurn('b'), {
          'data-side': 'b',
        }),
      ),
      last &&
        h(
          'p',
          { className: 'field-note' },
          t('Markierter Zug', 'Marked move') + ' · ' + last.from + ' → ' + last.to,
        ),
    )
    const castling =
      rights.length > 0 &&
      h(
        'fieldset',
        null,
        h('legend', null, t('Rochaderechte', 'Castling rights')),
        h(
          'div',
          { className: 'import-choices' },
          choice(
            t('Keine', 'None'),
            history === 'chosen' && !checked.castling.length,
            () => chooseRights([]),
            { 'data-rights': 'none' },
          ),
          choice(
            t('Alle möglichen', 'All possible'),
            history === 'chosen' && checked.castling.length === rights.length,
            () => chooseRights(rights),
            { 'data-rights': 'all' },
          ),
          choice(t('Unbekannt', 'Unknown'), history === 'unknown', () => chooseRights([], 'unknown'), {
            'data-rights': 'unknown',
          }),
        ),
        history === 'unknown' &&
          h(
            'p',
            { className: 'field-note' },
            t('Annahme für die Analyse · keine Rochade', 'Analysis assumption · no castling'),
          ),
        h(
          'div',
          { className: 'import-checks' },
          ...rights.map((r) =>
            h(
              'label',
              { key: r },
              h('input', {
                type: 'checkbox',
                value: r,
                checked: checked.castling.includes(r),
                onChange: (e) =>
                  chooseRights(
                    e.target.checked ? [...checked.castling, r] : checked.castling.filter((k) => k !== r),
                  ),
              }),
              de[r],
            ),
          ),
        ),
      )
    const ep =
      options.length > 0 &&
      h(
        'fieldset',
        null,
        h('legend', null, 'En passant'),
        h(
          'p',
          { className: 'field-note' },
          t('War der letzte Zug ein Doppelschritt?', 'Was the last move a double pawn push?'),
        ),
        h(
          'div',
          { className: 'import-choices' },
          ...['-', ...options, 'unknown'].map((sq) =>
            choice(
              sq === '-'
                ? t('Keiner', 'None')
                : sq === 'unknown'
                  ? t('Unbekannt', 'Unknown')
                  : sq[0] + (turn === 'w' ? '7' : '2') + ' → ' + sq[0] + (turn === 'w' ? '5' : '4'),
              chosen === sq,
              () => commit({ capture: sq, known: false }),
              { key: sq, 'data-ep': sq },
            ),
          ),
        ),
        chosen === 'unknown' &&
          h(
            'p',
            { className: 'field-note' },
            t('Annahme für die Analyse · kein En passant', 'Analysis assumption · no en passant'),
          ),
      )
    const fenForm =
      fenText !== null &&
      h(
        'div',
        { className: 'review-fen' },
        h(
          'label',
          null,
          t('Vollständige FEN', 'Complete FEN'),
          h('textarea', {
            value: fenText,
            autoFocus: true,
            spellCheck: false,
            autoCapitalize: 'none',
            onChange: (e) => {
              typeFen(e.target.value)
              fail(false)
            },
          }),
        ),
        error &&
          h(
            'p',
            { role: 'alert' },
            t('Ungültige FEN. Prüfe alle sechs Angaben.', 'Invalid FEN. Check all six fields.'),
          ),
        h(
          'div',
          { className: 'import-choices' },
          button(t('Zurück', 'Back'), () => {
            typeFen(null)
            fail(false)
          }),
          button(t('FEN übernehmen', 'Apply FEN'), applyFen, { 'data-action': 'apply-fen' }),
        ),
      )
    const replace = h(
      'div',
      { className: 'import-actions' },
      button(t('FEN eingeben', 'Enter FEN'), () => typeFen(''), { 'data-action': 'fen' }),
      button(t('Neues Bild wählen', 'Choose new image'), () => input.current.click(), {
        'data-action': 'replace',
      }),
      h('input', {
        ref: input,
        type: 'file',
        accept: 'image/*',
        hidden: true,
        onChange: (e) => {
          const file = e.target.files[0]
          e.target.value = ''
          if (file && leaveReview(t)) onReplace(file)
        },
      }),
    )
    return h(
      'section',
      {
        className: 'import-review',
        'data-testid': 'import-review',
        'data-dirty': String(dirty),
        'data-reasons': start.join(','),
        'data-open': reasons.join(','),
        'data-source': draft.assumptions.source,
        'data-bottom': observation.orientation,
      },
      h(
        'div',
        { className: 'review-navigation' },
        h('h1', null, t('Import prüfen', 'Check import')),
        button(t('↶ Rückgängig', '↶ Undo'), undo, {
          'data-action': 'undo',
          disabled: !past.length || fenText !== null,
        }),
        button(t('Abbrechen', 'Cancel'), () => {
          if (leaveReview(t)) onCancel()
        }),
      ),
      h(
        'div',
        { className: 'import-grid' },
        visual,
        h(
          'div',
          { className: 'import-settings' },
          notice,
          fenForm,
          fenText === null &&
            h(
              React.Fragment,
              null,
              askBottom,
              !orientation &&
                h(
                  React.Fragment,
                  null,
                  selected && inspector(),
                  errors.length > 0 &&
                    h(
                      'div',
                      { role: 'alert', className: 'validation', 'data-testid': 'fast-invalid-position' },
                      ...errors.map((msg) => h('p', { key: msg }, t(msg))),
                    ),
                  material.length > 0 && replace,
                  side,
                  castling,
                  ep,
                ),
              button(t('Bestätigen und analysieren', 'Confirm and analyze'), submit, {
                className: 'primary-button full-width',
                'data-testid': 'accept-import',
                disabled: !canAccept,
              }),
              (!material.length || orientation) && replace,
            ),
        ),
      ),
    )
  }
  return { Review, fromImage, needsReview, suggestBottom, leaveReview }
}
