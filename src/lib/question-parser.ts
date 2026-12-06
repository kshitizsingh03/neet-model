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
  // Remove leading bullet if any
  cleaned = cleaned.replace(/^[-*•]\s+/, '').trim()
  // Remove leading Q1. / Question 1: / 1. / 1) / Q.1:
  cleaned = cleaned.replace(
    /^(?:\*\*\s*)?(?:q(?:uestion)?\s*\.?\s*\d{1,2}|\d{1,2}|q(?:uestion)?)\s*[.):\-]+\s*(?:\*\*\s*)?/i,
    ''
  )
  return unwrapOuterBold(cleaned)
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

  // Also strip leading checkmark if someone put "✓Option text"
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

  // Check if user marked option like "*B) text" (no space between * and B)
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

  // Standard letter option: A) ..., A. ..., (A) ..., - A) ..., Option A: ...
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

  // Fallback: match against option text
  const normalizedVal = rawVal.toLowerCase()
  const idx = options.findIndex(o => o.trim().toLowerCase() === normalizedVal && o.trim() !== '')
  return idx >= 0 ? idx : null
}

function isExplanationLine(line: string): boolean {
  return /^(?:[-*•]\s+)?(?:\*\*)?(?:explanation|explain|reason|rationale|note|hint)\s*(?:\*\*)?\s*[:\-]/i.test(
    line.trim()
  )
}

function looksLikeNewQuestionStart(line: string): boolean {
  const t = unwrapOuterBold(line.trim())
  return /^(?:q(?:uestion)?\s*\.?\s*\d{1,2}|\d{1,2})\s*[.):\-]+\s+/i.test(t)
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
 * Parses pasted raw MCQ text (single question or multiple questions) into structured QuestionDraft-compatible items.
 */
export function parsePastedQuestions(rawInput: string): ParsedQuestion[] {
  const normalized = rawInput.replace(/\r\n/g, '\n').trim()
  if (!normalized) return []

  const rawLines = normalized.split('\n')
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

    // 1. Explanation line (skip while building/after options)
    if (isExplanationLine(trimmed) && (optCount > 0 || current.inAfterAnswer)) {
      current.inExplanation = true
      sawBlankLine = false
      continue
    }

    // If we were inside an explanation paragraph, stay in it until a new question marker or blank-separated non-explanation
    if (current.inExplanation) {
      if (looksLikeNewQuestionStart(trimmed) || sawBlankLine) {
        flushCurrent()
        // fall through to process this line as start of next question
      } else {
        sawBlankLine = false
        continue
      }
    }

    // 2. Answer line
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

    // 3. Option line check
    const allowNumericOption =
      hasQuestion &&
      !current.inAfterAnswer &&
      (current.filledOptions.size === 0 || current.numericMode)

    const optMatch = matchOptionLine(trimmed, allowNumericOption)

    if (optMatch) {
      // Check if numeric "1."/"2." actually represents a new numbered question
      const isSequentialNumeric =
        optMatch.isNumeric &&
        ((current.filledOptions.size === 0 && optMatch.index === 0) ||
          (current.numericMode &&
            !current.filledOptions.has(optMatch.index) &&
            optMatch.index === current.filledOptions.size))

      if (optMatch.isNumeric && !isSequentialNumeric) {
        // Not a sequential option -> treat as new numbered question
        if (current.filledOptions.size > 0 || current.inAfterAnswer) {
          flushCurrent()
        }
        current.questionLines.push(trimmed)
        sawBlankLine = false
        continue
      }

      // If letter option A repeats after we already filled options, it's a new question block
      if (!optMatch.isNumeric && current.filledOptions.has(optMatch.index) && current.filledOptions.size >= 2) {
        flushCurrent()
      }

      // If we're already after an answer line, a new option means something unusual; normally flush first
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

    // 4. Plain text line (not answer, not option)
    const shouldStartNewQuestion =
      current.inAfterAnswer ||
      current.filledOptions.size >= 4 ||
      (current.filledOptions.size >= 2 && (looksLikeNewQuestionStart(trimmed) || sawBlankLine))

    if (shouldStartNewQuestion) {
      flushCurrent()
    } else if (current.lastOptionIndex !== null && !sawBlankLine) {
      // Multi-line continuation of the previous option
      current.options[current.lastOptionIndex] =
        `${current.options[current.lastOptionIndex]} ${trimmed}`.trim()
      sawBlankLine = false
      continue
    }

    current.questionLines.push(trimmed)
    sawBlankLine = false
  }

  flushCurrent()

  // Fallback for plain-line pastes with NO A/B/C/D or 1-4 prefixes at all
  const noOptionsParsed =
    results.length > 0 &&
    results.every(q => q.options.every(o => o === ''))

  if (noOptionsParsed) {
    const blocks = normalized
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
