// The desktop tab strip (SPEC §10.14) above the page.

import { type PointerEvent, useRef, useState } from "react";
import { UNREADABLE } from "../../shared/crypto/fields";
import { CrossIcon, PlusIcon } from "../components/icons";
import { useListData } from "../data";
import { isApple } from "../keyboard/keys";
import { useTabs } from "./TabsProvider";

const LISTS: Record<string, string> = {
	inbox: "Inbox",
	today: "Today",
	upcoming: "Upcoming",
	anytime: "Anytime",
	someday: "Someday",
	overdue: "Overdue",
	logbook: "Logbook",
	trash: "Trash",
	deadlines: "Deadlines",
	notes: "Task Notes",
	settings: "Settings",
	share: "Quick Entry",
};

/** A tab's name: the list, project, area, Life Bucket, tag or to-do it shows. */
export function useTabTitle(): (path: string) => string {
	const { data, areas, buckets, projects, tags } = useListData();
	return (path) => {
		const [, first = "", id] = path.split("?")[0]?.split("/") ?? [];
		const text = (title: string | undefined, fallback: string) =>
			title === UNREADABLE ? "🔒" : title || fallback;
		if (id) {
			switch (first) {
				case "notes":
					return text(data.todos.find((t) => t.id === id)?.title, "New Task");
				case "project":
					return text(projects.get(id)?.title, "New Project");
				case "area":
					return text(areas.get(id)?.title, "New Area");
				case "bucket":
					return text(buckets.get(id)?.title, "New Life Bucket");
				case "tag":
					return text(tags.get(id)?.title, "Tag");
			}
		}
		return LISTS[first] ?? "mythings";
	};
}

/** Pixels the pointer moves before a press on a tab becomes a drag. */
const DRAG_THRESHOLD = 6;

type Drag = {
	id: string;
	/** Where the pointer went down, and how far it has moved since. */
	startX: number;
	dx: number;
	/** The tabs' positions when the drag started, left to right. */
	slots: { id: string; center: number; width: number }[];
	moving: boolean;
};

/** Where the dragged tab would land: the number of other tabs left of its middle. */
function dropIndex(drag: Drag): number {
	const own = drag.slots.find((s) => s.id === drag.id);
	if (!own) return 0;
	const middle = own.center + drag.dx;
	return drag.slots.filter((s) => s.id !== drag.id && s.center < middle).length;
}

/** How far each tab is shifted while another is dragged past it. */
function offsetFor(drag: Drag, id: string): number {
	if (!drag.moving) return 0;
	if (id === drag.id) return drag.dx;
	const from = drag.slots.findIndex((s) => s.id === drag.id);
	const at = drag.slots.findIndex((s) => s.id === id);
	const to = dropIndex(drag);
	const width = (drag.slots[from]?.width ?? 0) + 2;
	if (from < at && at <= to) return -width;
	if (to <= at && at < from) return width;
	return 0;
}

/**
 * Dragging a tab sideways reorders it. Listens on the window once a tab is
 * pressed, so the drag keeps going wherever the pointer goes; a press that
 * doesn't move is an ordinary click.
 */
function useTabDrag(move: (id: string, to: number) => void) {
	const [drag, setDrag] = useState<Drag | null>(null);
	/** Set after a drag so the click the browser sends next doesn't count. */
	const justDragged = useRef(false);

	const onPointerDown = (e: PointerEvent<HTMLElement>, id: string) => {
		if (e.button !== 0 || e.pointerType === "touch") return;
		const strip = e.currentTarget.parentElement;
		if (!strip) return;
		const slots = [...strip.querySelectorAll<HTMLElement>("[data-tab-id]")].map(
			(el) => {
				const box = el.getBoundingClientRect();
				return {
					id: el.dataset.tabId ?? "",
					center: box.left + box.width / 2,
					width: box.width,
				};
			},
		);
		let current: Drag = { id, startX: e.clientX, dx: 0, slots, moving: false };
		const onMove = (ev: globalThis.PointerEvent) => {
			const dx = ev.clientX - current.startX;
			const moving = current.moving || Math.abs(dx) >= DRAG_THRESHOLD;
			if (!moving) return;
			current = { ...current, dx, moving };
			setDrag(current);
		};
		const finish = (commit: boolean) => {
			window.removeEventListener("pointermove", onMove);
			window.removeEventListener("pointerup", onUp);
			window.removeEventListener("pointercancel", onCancel);
			window.removeEventListener("keydown", onKey, true);
			if (current.moving) {
				justDragged.current = true;
				setTimeout(() => {
					justDragged.current = false;
				}, 0);
				const from = current.slots.findIndex((s) => s.id === current.id);
				const to = dropIndex(current);
				if (commit && to !== from) move(current.id, to);
			}
			setDrag(null);
		};
		const onUp = () => finish(true);
		const onCancel = () => finish(false);
		const onKey = (ev: KeyboardEvent) => {
			if (ev.key === "Escape" && current.moving) {
				ev.preventDefault();
				finish(false);
			}
		};
		window.addEventListener("pointermove", onMove);
		window.addEventListener("pointerup", onUp);
		window.addEventListener("pointercancel", onCancel);
		window.addEventListener("keydown", onKey, true);
	};

	/** Swallows the click that ends a drag, so dropping a tab doesn't also switch to another. */
	const onClickCapture = (e: React.MouseEvent) => {
		if (!justDragged.current) return;
		e.preventDefault();
		e.stopPropagation();
	};

	return { drag, onPointerDown, onClickCapture };
}

export function TabStrip() {
	const { enabled, state, newTab, close, select, move } = useTabs();
	const title = useTabTitle();
	const { drag, onPointerDown, onClickCapture } = useTabDrag(move);
	if (!enabled) return null;
	const mod = isApple ? "⌥⌘" : "Ctrl+Alt+";
	return (
		<div
			role="tablist"
			aria-label="Tabs"
			onClickCapture={onClickCapture}
			className="flex h-9 items-end gap-0.5 overflow-x-auto border-b border-[var(--border)] bg-[var(--bg-sidebar)] px-2 pt-1"
		>
			{state.tabs.map((tab) => (
				<TabItem
					key={tab.id}
					id={tab.id}
					name={title(tab.path)}
					active={tab.id === state.activeId}
					closable={state.tabs.length > 1}
					closeHint={`Close tab (${mod}W)`}
					offset={drag ? offsetFor(drag, tab.id) : 0}
					dragging={drag?.moving === true && drag.id === tab.id}
					settling={drag?.moving === true && drag.id !== tab.id}
					onPointerDown={(e) => onPointerDown(e, tab.id)}
					onSelect={() => select(tab.id)}
					onClose={() => close(tab.id)}
				/>
			))}
			<button
				type="button"
				aria-label="New tab"
				title={`New tab (${isApple ? "⌘T or ⌥⌘T" : "Ctrl+T or Ctrl+Alt+T"})`}
				onClick={() => newTab()}
				className="mb-0.5 ml-1 shrink-0 rounded-md p-1.5 text-[var(--fg-muted)] transition-colors duration-150 hover:bg-[var(--hover)] hover:text-[var(--fg)] focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent"
			>
				<PlusIcon className="size-4" />
			</button>
		</div>
	);
}

/** One tab: click to switch, drag sideways to reorder, middle-click or × to close. */
function TabItem({
	id,
	name,
	active,
	closable,
	closeHint,
	offset,
	dragging,
	settling,
	onPointerDown,
	onSelect,
	onClose,
}: {
	id: string;
	name: string;
	active: boolean;
	closable: boolean;
	closeHint: string;
	/** Pixels this tab is shifted sideways during a drag. */
	offset: number;
	dragging: boolean;
	/** Another tab is being dragged: slide smoothly out of its way. */
	settling: boolean;
	onPointerDown: (e: PointerEvent<HTMLElement>) => void;
	onSelect: () => void;
	onClose: () => void;
}) {
	return (
		<div
			data-tab-id={id}
			onPointerDown={onPointerDown}
			style={offset ? { transform: `translateX(${offset}px)` } : undefined}
			className={`group/tab relative flex h-8 max-w-52 min-w-24 shrink items-center rounded-t-lg text-sm select-none ${
				dragging
					? "z-10 cursor-grabbing shadow-md"
					: settling
						? "transition-[transform,color,background-color] duration-150 motion-reduce:transition-none"
						: "transition-colors duration-150"
			} ${
				active || dragging
					? "bg-[var(--bg)] text-[var(--fg)] shadow-[0_1px_0_var(--bg)] ring-1 ring-[var(--border)]"
					: "text-[var(--fg-muted)] hover:bg-[var(--hover)] hover:text-[var(--fg)]"
			}`}
		>
			<button
				type="button"
				role="tab"
				aria-selected={active}
				title={name}
				onClick={onSelect}
				onAuxClick={(e) => {
					if (e.button === 1) {
						e.preventDefault();
						onClose();
					}
				}}
				className="h-full min-w-0 flex-1 truncate rounded-t-lg pr-1 pl-3 text-left focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent"
			>
				{name}
			</button>
			{closable && (
				<button
					type="button"
					aria-label={`Close ${name}`}
					title={closeHint}
					onClick={onClose}
					className={`mr-1 shrink-0 rounded p-1 transition-opacity duration-150 hover:bg-[var(--hover)] focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent ${
						active ? "" : "opacity-0 group-hover/tab:opacity-100"
					}`}
				>
					<CrossIcon className="size-3" />
				</button>
			)}
		</div>
	);
}
