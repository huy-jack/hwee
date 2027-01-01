import type { Halted, LiveEvent, Meter, Pending, Work } from "../../src/live.ts";
import type { Moves } from "../../src/moved.ts";
import type { Session } from "../../src/sessions.ts";
import type { Item, Todo } from "../../src/transcript.ts";

/** The shapes the server sends. Only types, so no server code comes into the page. */
export type { Ask, Control, Option } from "../../src/sessions.ts";
export type { Listed as Session } from "../../src/asking.ts";
export type { Holder } from "../../src/holder.ts";
export type { Item, Todo } from "../../src/transcript.ts";
export type { Catalog, Halted, McpServer, Meter, Pending, Work } from "../../src/live.ts";
export type { TerminalInfo } from "../../src/terminals.ts";
export type { ScreenEvent, Tab, Touch } from "../../src/browser.ts";
export type { Mine } from "../../src/my-chrome.ts";
export type { Doc, Match } from "../../src/extras.ts";
export type { FolderLook } from "../../src/folders.ts";
export type { Done, Output, Results } from "../../src/results.ts";
export type { AllMedia, Talk as MediaTalk } from "../../src/allmedia.ts";
export type { Cleaned } from "../../src/clean.ts";
export type { Batch } from "../../src/trash.ts";
export type { Gallery, Group as PictureGroup, Piece } from "../../src/gallery.ts";
export type { NamedFile, SessionFile, SessionFiles } from "../../src/files.ts";
export type { FileText } from "../../src/filetext.ts";
export type { Change, Check, FileDiff, Folder, Pr, PrFile, Scope } from "../../src/work.ts";
export type { Platform } from "../../src/prlinks.ts";
export type { Health, Leftover, Point, Used } from "../../src/health.ts";
export type { TokenUse, Tokens, Use } from "../../src/tokens.ts";
export type { Group, Link, Named, Service, Ticket, TicketLook, Why } from "../../src/tickets.ts";
export type { User, Users } from "../../src/usage.ts";
export type { Shown as Update, UpdateNow } from "../../src/update.ts";
export type { Profile, ProfileInfo } from "../../src/profile.ts";
export type { Cleared } from "../../src/marks.ts";
export type { Label } from "../../src/label.ts";
export type { Recall } from "../../src/recall.ts";
export type { Stops } from "../../src/live.ts";
export type { Stop } from "../../src/stop.ts";
export type { Moves, ShownMove } from "../../src/moved.ts";
export type { Several as Moving } from "../../src/several.ts";
export type { Target, Targets } from "../../src/targets.ts";
export type { Room, Window as Limit } from "../../src/room.ts";
export type { Detail, LoginCheck, ShownProfile } from "../../src/profiles.ts";
export type { Settings, StartWith } from "../../src/settings.ts";
export type { Agenda, Source } from "../../src/agenda.ts";
export type { News, NewsItem } from "../../src/news.ts";
export type { Group as AgendaGroup, Row as AgendaRow } from "../../src/agenda-rules.ts";

/** The first message of a stream: all there is until now. The last six are there only when the session is open in the dashboard. */
type Snapshot = { type: "snapshot"; /** Not there from an older session service. */ edits?: true; session: Session; items: Item[]; partial: string; pending: Pending[]; work: Work[]; todos: Todo[]; mode?: string; model?: string; effort?: string; halted?: Halted; meter?: Meter; suggestion?: string; move?: Moves };
export type StreamEvent = Snapshot | LiveEvent | { type: "move"; move: Moves };
