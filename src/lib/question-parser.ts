export interface ParsedQuestion {
  question_text: string
  options: [string, string, string, string]
  correct_option: number | null
  answerDetected: boolean
}

function unwrapOuterBold(text: string): string {
  const trimmed = text.trim()
  if (trimmed.startsWith('**') && trimmed.endsWith('**') && trimmed.length > 4) {
    const inner = trimmed.slice(2, -2).trim()
    if (!inner.includes('**')) {
      return inner
    }
  }
  return trimmed
}

function stripQuestionPrefix(text: string): string {
  let cleaned = unwrapOuterBold(text.trim())
  cleaned = cleaned.replace(/^[-*•]\s+/, '').trim()
  // Remove leading Q1. / Q100. / Question 1: / 1. / 1) / Q.1:
  cleaned = cleaned.replace(
    /^(?:\*\*\s*)?(?:q(?:uestion)?\s*\.?\s*\d{1,4}|\d{1,4}|q(?:uestion)?)\s*[.):-]+\s*(?:\*\*\s*)?/i,
    ''
  )
  return unwrapOuterBold(cleaned)
}

function extractQuestionNumber(line: string): number | null {
  const t = unwrapOuterBold(line.trim()).replace(/^[-*•]\s+/, '')
  const m = t.match(/^(?:q(?:uestion)?\s*\.?\s*(\d{1,4})|(\d{1,4}))\s*[.):-]+(?:\s+|$)/i)
  if (!m) return null
  const num = parseInt(m[1] || m[2], 10)
  return Number.isFinite(num) ? num : null
}

function isExplicitQStart(line: string): boolean {
  const t = unwrapOuterBold(line.trim()).replace(/^[-*•]\s+/, '')
  return /^q(?:uestion)?\s*\.?\s*\d{1,4}\s*[.):-]+(?:\s+|$)/i.test(t)
}

function isBareNumberedStart(line: string): boolean {
  const t = unwrapOuterBold(line.trim()).replace(/^[-*•]\s+/, '')
  return /^\d{1,4}\s*[.):-]+\s+\S/.test(t)
}

/**
 * Splits lines that contain multiple options on the same line, e.g.:
 * "What is 2+2? A) 3  B) 4  C) 5  D) 6"
 * or "A. React   B. Vue"
 */
function expandInlineOptions(line: string): string[] {
  const markerRegex = /(?:^|\s|[|;/])\s*(?:\(([A-Da-d])\)|([A-Da-d])[.):])\s+/g
  const matches: Array<{ letterIndex: number; splitStart: number; markerStart: number }> = []

  let m: RegExpExecArray | null
  while ((m = markerRegex.exec(line)) !== null) {
    const letter = (m[1] || m[2] || '').toUpperCase()
    const letterIndex = letter.charCodeAt(0) - 65 // A=0..D=3
    const fullMatch = m[0]
    const leadingSepMatch = fullMatch.match(/^(\s|[|;/])+/)
    const leadingLen = leadingSepMatch ? leadingSepMatch[0].length : 0
    matches.push({
      letterIndex,
      splitStart: m.index,
      markerStart: m.index + leadingLen,
    })
  }

  if (matches.length < 2) {
    return [line]
  }

  // Keep only an ascending sequence of option markers (e.g. A, B, C, D or C, D)
  const valid: typeof matches = []
  for (const item of matches) {
    if (valid.length === 0) {
      if (item.letterIndex === 0 || item.letterIndex === 2) {
        valid.push(item)
      }
    } else {
      const prev = valid[valid.length - 1]
      if (item.letterIndex === prev.letterIndex + 1) {
        valid.push(item)
      }
    }
  }

  if (valid.length < 2) {
    return [line]
  }

  const parts: string[] = []
  const prefixText = line.slice(0, valid[0].splitStart).trim()
  if (prefixText) {
    parts.push(prefixText)
  }

  for (let i = 0; i < valid.length; i++) {
    const start = valid[i].markerStart
    const end = i + 1 < valid.length ? valid[i + 1].splitStart : line.length
    const segment = line
      .slice(start, end)
      .replace(/[|;]\s*$/, '')
      .trim()
    if (segment) {
      parts.push(segment)
    }
  }

  return parts.length > 0 ? parts : [line]
}

function cleanOptionText(raw: string): { text: string; markedCorrect: boolean } {
  let text = raw.trim()
  let markedCorrect = false

  const correctSuffixes = [
    /\s*(?:\(|\[)\s*(?:correct(?:\s+answer)?|ans(?:wer)?|right)\s*(?:\)|\])\s*$/i,
    /\s*[✓✔✅]\s*$/,
    /\s+\*\s*$/,
  ]

  for (const rx of correctSuffixes) {
    if (rx.test(text)) {
      text = text.replace(rx, '').trim()
      markedCorrect = true
    }
  }

  if (/^[✓✔✅]\s*/.test(text)) {
    text = text.replace(/^[✓✔✅]\s*/, '').trim()
    markedCorrect = true
  }

  return { text: unwrapOuterBold(text), markedCorrect }
}

interface MatchedOption {
  index: number
  text: string
  isNumeric: boolean
  markedCorrect: boolean
}

function matchOptionLine(line: string, allowNumeric: boolean): MatchedOption | null {
  const trimmed = line.trim()
  if (!trimmed) return null

  const starredLetterMatch = trimmed.match(
    /^\*(?:\*\*)?(?:opt(?:ion)?\.?\s*)?(?:\(([A-Da-d])\)|([A-Da-d])(?:[.):]|\s+-))\s*(?:\*\*)?\s*(.+)$/i
  )
  if (starredLetterMatch) {
    const letter = (starredLetterMatch[1] || starredLetterMatch[2]).toUpperCase()
    const cleaned = cleanOptionText(starredLetterMatch[3])
    return {
      index: letter.charCodeAt(0) - 65,
      text: cleaned.text,
      isNumeric: false,
      markedCorrect: true,
    }
  }

  const letterMatch = trimmed.match(
    /^(?:[-*•]\s+)?(?:\*\*)?(?:opt(?:ion)?\.?\s*)?(?:\(([A-Da-d])\)|\[([A-Da-d])\]|([A-Da-d])(?:[.):]|\s+-))\s*(?:\*\*)?\s*(.+)$/i
  )
  if (letterMatch) {
    const letter = (letterMatch[1] || letterMatch[2] || letterMatch[3]).toUpperCase()
    const cleaned = cleanOptionText(letterMatch[4])
    return {
      index: letter.charCodeAt(0) - 65,
      text: cleaned.text,
      isNumeric: false,
      markedCorrect: cleaned.markedCorrect,
    }
  }

  if (allowNumeric) {
    const numMatch = trimmed.match(
      /^(?:[-*•]\s+)?(?:\*\*)?(?:\(([1-4])\)|\[([1-4])\]|([1-4])[.):])\s*(?:\*\*)?\s*(.+)$/
    )
    if (numMatch) {
      const num = parseInt(numMatch[1] || numMatch[2] || numMatch[3], 10)
      const cleaned = cleanOptionText(numMatch[4])
      return {
        index: num - 1,
        text: cleaned.text,
        isNumeric: true,
        markedCorrect: cleaned.markedCorrect,
      }
    }
  }

  return null
}

function isExplicitAnswerHeader(line: string): boolean {
  return /^(?:[-*•]\s+)?(?:\*\*)?(?:ans(?:wer)?|correct(?:\s*(?:ans(?:wer)?|option))?|right\s*(?:ans(?:wer)?|option)|key|sol(?:ution)?)\s*(?:\*\*)?\s*[:\-=]/i.test(
    line.trim()
  )
}

function matchAnswerLine(line: string, options: [string, string, string, string]): number | null {
  const m = line
    .trim()
    .match(
      /^(?:[-*•]\s+)?(?:\*\*)?(?:ans(?:wer)?|correct(?:\s*(?:ans(?:wer)?|option))?|right\s*(?:ans(?:wer)?|option)|key|sol(?:ution)?)\s*(?:\*\*)?\s*[:\-=]\s*(.+)$/i
    )
  if (!m) return null

  const rawVal = unwrapOuterBold(m[1].replace(/\*\*/g, '').trim())
  const tokenMatch = rawVal.match(/^(?:opt(?:ion)?\.?\s*)?(?:\(([A-Da-d1-4])\)|([A-Da-d1-4]))(?=$|[\s).:\-,])/i)
  if (tokenMatch) {
    const token = (tokenMatch[1] || tokenMatch[2]).toUpperCase()
    if (token >= 'A' && token <= 'D') return token.charCodeAt(0) - 65
    if (token >= '1' && token <= '4') return parseInt(token, 10) - 1
  }

  const normalizedVal = rawVal.toLowerCase()
  const idx = options.findIndex(o => o.trim().toLowerCase() === normalizedVal && o.trim() !== '')
  return idx >= 0 ? idx : null
}

function isExplanationLine(line: string): boolean {
  return /^(?:[-*•]\s+)?(?:\*\*)?(?:explanation|explain|reason|rationale|note|hint)\s*(?:\*\*)?\s*[:-]/i.test(
    line.trim()
  )
}

function looksLikeNewQuestionStart(line: string): boolean {
  const t = unwrapOuterBold(line.trim())
  return /^(?:q(?:uestion)?\s*\.?\s*\d{1,4}|\d{1,4})\s*[.):-]+\s+/i.test(t)
}

/**
 * Detects multi-word ALL-CAPS section headings like:
 * "CHEMICAL COORDINATION AND INTEGRATION" or "THERMAL PROPERTIES OF MATTER (no heat transfer)"
 */
function isLikelySectionHeader(line: string): boolean {
  const trimmed = unwrapOuterBold(line.trim())
  if (!trimmed || trimmed.length < 12) return false
  if (/^(?:q(?:uestion)?\s*\.?\s*\d|ans|correct|explanation)/i.test(trimmed)) return false
  if (/^(?:[A-Da-d]|[1-4])\s*[.):]/.test(trimmed)) return false

  // Strip optional parenthetical note like "(no heat transfer)" for case analysis
  const mainPart = trimmed.replace(/\([^)]*\)\s*$/, '').trim()
  const words = mainPart.split(/\s+/).filter(Boolean)
  if (words.length < 2) return false

  const letters = mainPart.replace(/[^a-zA-Z]/g, '')
  if (letters.length < 6) return false
  const upperCount = (mainPart.match(/[A-Z]/g) || []).length
  return upperCount / letters.length >= 0.85
}

/**
 * Parses an answer key string such as:
 * "1. B  2. C  3-A  Q4: D" or "1 B, 2 C, 3 A"
 */
export function parseAnswerKeyText(rawKey: string): Map<number, number> {
  const map = new Map<number, number>()
  const cleaned = rawKey.replace(/\r\n/g, '\n').trim()
  if (!cleaned) return map

  const rx = /(?:^|[\s,;|\n])q?\s*\.?\s*(\d{1,4})\s*(?:[.):\-=\s]+|(?=\())\s*(?:\(([A-Da-d1-4])\)|([A-Da-d1-4]))(?=$|[\s,;|\n.)])/gi
  let m: RegExpExecArray | null
  while ((m = rx.exec(cleaned)) !== null) {
    const qNum = parseInt(m[1], 10)
    const tok = (m[2] || m[3] || '').toUpperCase()
    if (!Number.isFinite(qNum) || qNum < 1) continue
    if (tok >= 'A' && tok <= 'D') {
      map.set(qNum, tok.charCodeAt(0) - 65)
    } else if (tok >= '1' && tok <= '4') {
      map.set(qNum, parseInt(tok, 10) - 1)
    }
  }
  return map
}

function splitTrailingAnswerKeySection(rawInput: string): {
  body: string
  answerKeyMap: Map<number, number>
} {
  const lines = rawInput.split('\n')
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].trim()
    if (/^(?:\*\*)?(?:answer\s*key|answers|key)\s*(?:\*\*)?\s*[:-]?\s*$/i.test(t) ||
        /^(?:\*\*)?(?:answer\s*key|answers)\s*(?:\*\*)?\s*[:-]\s*\S/i.test(t)) {
      const candidateKeyText = lines.slice(i).join('\n')
      const parsedMap = parseAnswerKeyText(candidateKeyText)
      if (parsedMap.size >= 2) {
        return {
          body: lines.slice(0, i).join('\n').trim(),
          answerKeyMap: parsedMap,
        }
      }
    }
  }
  return { body: rawInput, answerKeyMap: new Map() }
}

/**
 * Checks whether the last 4 non-empty lines match sequential A/B/C/D or 1/2/3/4 options.
 */
function matchTrailingExplicitOptions(lines: string[]): {
  stemLines: string[]
  options: [string, string, string, string]
  correctOption: number | null
} | null {
  if (lines.length < 5) return null
  const tail = lines.slice(-4)
  const matchedLetter = tail.map(l => matchOptionLine(l, false))
  if (
    matchedLetter.every((m, idx) => m !== null && m.index === idx)
  ) {
    const opts = matchedLetter.map(m => m!.text) as [string, string, string, string]
    const marked = matchedLetter.find(m => m!.markedCorrect)
    return {
      stemLines: lines.slice(0, -4),
      options: opts,
      correctOption: marked ? marked.index : null,
    }
  }

  const matchedNum = tail.map(l => matchOptionLine(l, true))
  if (
    matchedNum.every((m, idx) => m !== null && m.isNumeric && m.index === idx)
  ) {
    const opts = matchedNum.map(m => m!.text) as [string, string, string, string]
    const marked = matchedNum.find(m => m!.markedCorrect)
    return {
      stemLines: lines.slice(0, -4),
      options: opts,
      correctOption: marked ? marked.index : null,
    }
  }

  return null
}

function parseSingleNumberedBlock(
  rawLines: string[],
  hasNextBlock: boolean,
  answerKeyMap: Map<number, number>
): ParsedQuestion | null {
  // Trim leading/trailing empty lines
  let start = 0
  while (start < rawLines.length && !rawLines[start].trim()) start++
  let end = rawLines.length - 1
  while (end >= start && !rawLines[end].trim()) end--
  if (start > end) return null

  let lines = rawLines.slice(start, end + 1)
  const qNum = extractQuestionNumber(lines[0])

  // Strip trailing section header if followed by another numbered question
  if (hasNextBlock) {
    const nonEmptyCount = lines.filter(l => l.trim() !== '').length
    if (nonEmptyCount >= 6 && isLikelySectionHeader(lines[lines.length - 1])) {
      lines = lines.slice(0, -1)
      while (lines.length > 0 && !lines[lines.length - 1].trim()) {
        lines.pop()
      }
    }
  }

  // Extract explicit Answer / Explanation lines from the bottom
  let explicitAnsLine: string | null = null
  const contentLines: string[] = []
  let skippingExplanation = false

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim()
    if (!trimmed) {
      if (!skippingExplanation) contentLines.push('')
      continue
    }
    if (isExplicitAnswerHeader(trimmed) && contentLines.some(l => l.trim() !== '')) {
      explicitAnsLine = trimmed
      skippingExplanation = false
      continue
    }
    if (isExplanationLine(trimmed) && (explicitAnsLine !== null || contentLines.filter(l => l.trim()).length >= 4)) {
      skippingExplanation = true
      continue
    }
    if (skippingExplanation) {
      continue
    }
    contentLines.push(lines[i])
  }

  const nonEmpty = contentLines.map(l => l.trim()).filter(Boolean)
  if (nonEmpty.length === 0) return null

  // Clean question number prefix on first line
  const firstClean = stripQuestionPrefix(nonEmpty[0])
  const cleanedNonEmpty = [firstClean, ...nonEmpty.slice(1)]

  let questionText = ''
  let options: [string, string, string, string] = ['', '', '', '']
  let correctOption: number | null = null

  // 1. Check if last 4 lines are explicit A/B/C/D or 1/2/3/4 options
  const trailingExplicit = matchTrailingExplicitOptions(cleanedNonEmpty)
  if (trailingExplicit) {
    questionText = trailingExplicit.stemLines.join('\n').trim()
    options = trailingExplicit.options
    correctOption = trailingExplicit.correctOption
  } else {
    // 2. Check if inline options exist (only when there aren't already 4 plain option lines at the end)
    const expanded = cleanedNonEmpty.flatMap(l => expandInlineOptions(l))
    const expandedExplicit =
      cleanedNonEmpty.length < 5 ? matchTrailingExplicitOptions(expanded) : null

    if (expandedExplicit) {
      questionText = expandedExplicit.stemLines.join('\n').trim()
      options = expandedExplicit.options
      correctOption = expandedExplicit.correctOption
    } else if (cleanedNonEmpty.length >= 5) {
      // 3. Plain-line NEET/exam format: stem lines + last 4 lines as options
      const optStart = cleanedNonEmpty.length - 4
      questionText = cleanedNonEmpty.slice(0, optStart).join('\n').trim()
      const optResults = cleanedNonEmpty.slice(optStart).map(l => cleanOptionText(l))
      options = [
        optResults[0].text,
        optResults[1].text,
        optResults[2].text,
        optResults[3].text,
      ]
      const markedIdx = optResults.findIndex(o => o.markedCorrect)
      if (markedIdx >= 0) correctOption = markedIdx
    } else {
      // 4. Partial question (< 5 lines)
      questionText = cleanedNonEmpty[0]
      const rest = cleanedNonEmpty.slice(1).map(l => cleanOptionText(l))
      options = [
        rest[0]?.text || '',
        rest[1]?.text || '',
        rest[2]?.text || '',
        rest[3]?.text || '',
      ]
      const markedIdx = rest.findIndex(o => o.markedCorrect)
      if (markedIdx >= 0) correctOption = markedIdx
    }
  }

  if (explicitAnsLine) {
    const ansIdx = matchAnswerLine(explicitAnsLine, options)
    if (ansIdx !== null) correctOption = ansIdx
  }

  if (correctOption === null && qNum !== null && answerKeyMap.has(qNum)) {
    correctOption = answerKeyMap.get(qNum)!
  }

  if (!questionText && options.every(o => o === '')) return null

  return {
    question_text: questionText,
    options,
    correct_option: correctOption,
    answerDetected: correctOption !== null,
  }
}

function findNumberedQuestionStarts(lines: string[]): number[] {
  const explicitQIndices: number[] = []
  for (let i = 0; i < lines.length; i++) {
    if (isExplicitQStart(lines[i])) {
      explicitQIndices.push(i)
    }
  }

  // Prefer explicit "Q1.", "Q2.", ... markers when present (avoids colliding with 1..4 numeric options)
  if (explicitQIndices.length >= 2) {
    return explicitQIndices
  }

  // Check for bare numbered questions like "1. ...\n...\n\n2. ..."
  const bareIndices: number[] = []
  let expectedNum = 1
  for (let i = 0; i < lines.length; i++) {
    if (!isBareNumberedStart(lines[i])) continue
    const num = extractQuestionNumber(lines[i])
    if (num === expectedNum) {
      bareIndices.push(i)
      expectedNum++
    }
  }

  if (bareIndices.length >= 2) {
    // Ensure average block size is >= 4 non-empty lines (otherwise it's probably just 1..4 options!)
    const nonEmptyTotal = lines.filter(l => l.trim() !== '').length
    if (nonEmptyTotal / bareIndices.length >= 4) {
      return bareIndices
    }
  }

  if (explicitQIndices.length === 1) {
    return explicitQIndices
  }

  return []
}

interface QuestionBuilder {
  questionLines: string[]
  options: [string, string, string, string]
  filledOptions: Set<number>
  lastOptionIndex: number | null
  numericMode: boolean
  correctOption: number | null
  inAfterAnswer: boolean
  inExplanation: boolean
}

function createBuilder(): QuestionBuilder {
  return {
    questionLines: [],
    options: ['', '', '', ''],
    filledOptions: new Set<number>(),
    lastOptionIndex: null,
    numericMode: false,
    correctOption: null,
    inAfterAnswer: false,
    inExplanation: false,
  }
}

function finalizeBuilder(b: QuestionBuilder): ParsedQuestion | null {
  const rawQuestion = b.questionLines.join('\n').trim()
  const questionText = stripQuestionPrefix(rawQuestion)
  if (!questionText && b.filledOptions.size === 0) {
    return null
  }
  return {
    question_text: questionText,
    options: [
      b.options[0].trim(),
      b.options[1].trim(),
      b.options[2].trim(),
      b.options[3].trim(),
    ],
    correct_option: b.correctOption,
    answerDetected: b.correctOption !== null,
  }
}

/**
 * Parses pasted raw MCQ text (single question or up to 200 questions) into structured QuestionDraft-compatible items.
 */
export function parsePastedQuestions(rawInput: string): ParsedQuestion[] {
  const normalizedInput = rawInput.replace(/\r\n/g, '\n').trim()
  if (!normalizedInput) return []

  const { body, answerKeyMap } = splitTrailingAnswerKeySection(normalizedInput)
  if (!body) return []

  const rawLines = body.split('\n')

  // Fast & accurate numbered-question parser (handles Q1..Q200, plain options, Match-the-Column, Assertions, Section Headers)
  const questionStarts = findNumberedQuestionStarts(rawLines)
  if (questionStarts.length >= 2 || (questionStarts.length === 1 && rawLines.filter(l => l.trim()).length >= 5)) {
    const parsedFromBlocks: ParsedQuestion[] = []
    for (let i = 0; i < questionStarts.length; i++) {
      const blockStart = questionStarts[i]
      const blockEnd = i + 1 < questionStarts.length ? questionStarts[i + 1] : rawLines.length
      const parsed = parseSingleNumberedBlock(
        rawLines.slice(blockStart, blockEnd),
        i + 1 < questionStarts.length,
        answerKeyMap
      )
      if (parsed) {
        parsedFromBlocks.push(parsed)
      }
    }
    if (parsedFromBlocks.length > 0) {
      return parsedFromBlocks
    }
  }

  // General state-machine parser for unnumbered single/multi-question pastes
  const expandedLines: string[] = []
  for (const line of rawLines) {
    if (!line.trim()) {
      expandedLines.push('')
    } else {
      expandedLines.push(...expandInlineOptions(line))
    }
  }

  const results: ParsedQuestion[] = []
  let current = createBuilder()
  let sawBlankLine = false

  const flushCurrent = () => {
    const finalized = finalizeBuilder(current)
    if (finalized) results.push(finalized)
    current = createBuilder()
  }

  for (const line of expandedLines) {
    const trimmed = line.trim()
    if (!trimmed) {
      sawBlankLine = true
      continue
    }

    const hasQuestion = current.questionLines.length > 0
    const optCount = current.filledOptions.size

    if (isExplanationLine(trimmed) && (optCount > 0 || current.inAfterAnswer)) {
      current.inExplanation = true
      sawBlankLine = false
      continue
    }

    if (current.inExplanation) {
      if (looksLikeNewQuestionStart(trimmed) || sawBlankLine) {
        flushCurrent()
      } else {
        sawBlankLine = false
        continue
      }
    }

    if (isExplicitAnswerHeader(trimmed) && (current.questionLines.length > 0 || current.filledOptions.size > 0)) {
      const ansIdx = matchAnswerLine(trimmed, current.options)
      if (ansIdx !== null) {
        current.correctOption = ansIdx
      }
      current.inAfterAnswer = true
      current.lastOptionIndex = null
      sawBlankLine = false
      continue
    }

    const allowNumericOption =
      hasQuestion &&
      !current.inAfterAnswer &&
      (current.filledOptions.size === 0 || current.numericMode)

    const optMatch = matchOptionLine(trimmed, allowNumericOption)

    if (optMatch) {
      const isSequentialNumeric =
        optMatch.isNumeric &&
        ((current.filledOptions.size === 0 && optMatch.index === 0) ||
          (current.numericMode &&
            !current.filledOptions.has(optMatch.index) &&
            optMatch.index === current.filledOptions.size))

      if (optMatch.isNumeric && !isSequentialNumeric) {
        if (current.filledOptions.size > 0 || current.inAfterAnswer) {
          flushCurrent()
        }
        current.questionLines.push(trimmed)
        sawBlankLine = false
        continue
      }

      if (!optMatch.isNumeric && current.filledOptions.has(optMatch.index) && current.filledOptions.size >= 2) {
        flushCurrent()
      }

      if (current.inAfterAnswer) {
        flushCurrent()
      }

      if (optMatch.isNumeric) {
        current.numericMode = true
      }

      current.options[optMatch.index] = optMatch.text
      current.filledOptions.add(optMatch.index)
      current.lastOptionIndex = optMatch.index
      if (optMatch.markedCorrect) {
        current.correctOption = optMatch.index
      }
      sawBlankLine = false
      continue
    }

    const shouldStartNewQuestion =
      current.inAfterAnswer ||
      current.filledOptions.size >= 4 ||
      (current.filledOptions.size >= 2 && (looksLikeNewQuestionStart(trimmed) || sawBlankLine))

    if (shouldStartNewQuestion) {
      flushCurrent()
    } else if (current.lastOptionIndex !== null && !sawBlankLine) {
      current.options[current.lastOptionIndex] =
        `${current.options[current.lastOptionIndex]} ${trimmed}`.trim()
      sawBlankLine = false
      continue
    }

    current.questionLines.push(trimmed)
    sawBlankLine = false
  }

  flushCurrent()

  // Fallback for unnumbered plain-line pastes with NO A/B/C/D or 1-4 prefixes
  const noOptionsParsed =
    results.length > 0 &&
    results.every(q => q.options.every(o => o === ''))

  if (noOptionsParsed) {
    const blocks = body
      .split(/\n\s*\n+/)
      .map(block =>
        block
          .split('\n')
          .map(l => l.trim())
          .filter(Boolean)
      )
      .filter(lines => lines.length > 0)

    const fallbackResults: ParsedQuestion[] = []
    for (const lines of blocks) {
      if (lines.length >= 5) {
        const optStart = lines.length - 4
        const qText = stripQuestionPrefix(lines.slice(0, optStart).join('\n'))
        const opts = lines.slice(optStart).map(l => cleanOptionText(l))
        const correctIdx = opts.findIndex(o => o.markedCorrect)
        fallbackResults.push({
          question_text: qText,
          options: [opts[0].text, opts[1].text, opts[2].text, opts[3].text],
          correct_option: correctIdx >= 0 ? correctIdx : null,
          answerDetected: correctIdx >= 0,
        })
      } else if (lines.length >= 3) {
        const qText = stripQuestionPrefix(lines[0])
        const opts = lines.slice(1).map(l => cleanOptionText(l))
        const correctIdx = opts.findIndex(o => o.markedCorrect)
        fallbackResults.push({
          question_text: qText,
          options: [
            opts[0]?.text || '',
            opts[1]?.text || '',
            opts[2]?.text || '',
            opts[3]?.text || '',
          ],
          correct_option: correctIdx >= 0 ? correctIdx : null,
          answerDetected: correctIdx >= 0,
        })
      } else {
        fallbackResults.push({
          question_text: stripQuestionPrefix(lines.join('\n')),
          options: ['', '', '', ''],
          correct_option: null,
          answerDetected: false,
        })
      }
    }

    if (fallbackResults.length > 0) {
      return fallbackResults
    }
  }

  return results
}
