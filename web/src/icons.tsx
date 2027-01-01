import {
  ArrowDown, ArrowRightLeft, ArrowUp, ArrowUpLeft, Ban, Bell, Bookmark, BookOpen, Bot, ChartNoAxesColumnIncreasing, Check, ChevronDown, ChevronLeft, ChevronRight, Circle, CircleCheck, CircleDot, CircleQuestionMark, CircleX, Clock, Coffee, Copy, Download, Ellipsis, ExternalLink, Eye,
  FileDiff, Film, FileText, Focus, Folder, Gauge, GitBranch, GitMerge, GitPullRequestArrow, Globe, History, House, Image, Keyboard, List, ChartColumn, ListChecks, Lock, LogIn, Maximize, MessageSquare, Mic, Minimize2, PanelLeft, PanelRight, Pencil, Trash2, Pin, Play, Plug, Plus, Reply, RotateCw, Search, Settings, Share, Shield, Smartphone, Sparkle,
  Square, SquareArrowRight, SquareDot, SquareMinus, SquarePlus, Signal, SignalHigh, SignalLow, SignalMedium, Tag, Terminal, Ticket, TriangleAlert, Undo2, Volume2, Wrench, X, Zap, ZoomIn, ZoomOut, WrapText, type LucideIcon } from "lucide-react";

/** Every icon comes from Lucide (lucide.dev), so all have one grid. The size and the line are set in `public/app.css`. A new icon: add its Lucide name here, never a drawing of your own. */
const ICONS: Record<string, LucideIcon> = {
  undo: Undo2, diff: FileDiff, page: FileText, read: BookOpen, folder: Folder, image: Image, video: Film, sound: Volume2, fileadd: SquarePlus, filedel: SquareMinus, filemove: SquareArrowRight, fileedit: SquareDot,
  model: Sparkle, effort: ChartNoAxesColumnIncreasing, default: Shield, acceptEdits: Pencil, plan: List, auto: Zap,
  pull: GitPullRequestArrow, merge: GitMerge, branch: GitBranch, yes: CircleCheck, no: CircleX, wait: Clock, skip: Ban, eye: Eye,
  todo: Circle, doing: CircleDot, check: Check, tasks: ListChecks, low: SignalLow, medium: SignalMedium, high: SignalHigh, urgent: Signal,
  run: Terminal, web: Globe, lock: Lock, phone: Smartphone, awake: Coffee, share: Share, agent: Bot, ask: CircleQuestionMark, tool: Wrench, plug: Plug, gauge: Gauge, tokens: ChartColumn, history: History, alert: TriangleAlert,
  home: House, side: PanelLeft, panel: PanelRight, focus: Focus, gear: Settings, ticket: Ticket, bell: Bell, pin: Pin, tag: Tag, search: Search, install: Download, out: ExternalLink, copy: Copy, save: Bookmark, pencil: Pencil, trash: Trash2, reload: RotateCw, reply: Reply, take: LogIn, note: MessageSquare, play: Play, stop: Square, close: X, shrink: Minimize2, plus: Plus, zoom: ZoomIn, zoomout: ZoomOut, move: ArrowRightLeft, fit: Maximize, wrap: WrapText, dots: Ellipsis,
  mic: Mic, speak: Volume2, keyboard: Keyboard, up: ArrowUp, use: ArrowUpLeft, godown: ArrowDown, down: ChevronDown, right: ChevronRight, back: ChevronLeft,
};
/** Lucide has only outlines. These are filled in `public/app.css`: a result must be clear at 16 px, and a stop sign is a solid square. */
const FILLED: Record<string, string> = { yes: "disc", no: "disc", stop: "solid small", play: "solid", dots: "solid" };
/** A name without a drawing keeps its place empty. */
export const Icon = ({ name }: { name: string }) => { const Drawing = ICONS[name]; return Drawing ? <Drawing className={FILLED[name]} aria-hidden="true" /> : <svg aria-hidden="true" />; };
