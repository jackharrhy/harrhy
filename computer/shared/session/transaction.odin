// One fixed-step tick, resumed across the runtime and memory device calls.
// "pending" means the validator owns a prepared transaction. Only admission
// and commit may be retried. Input, guest execution and preparation run once.
package stitch_session

Timeline :: struct {
	tick_id, time_units, prev_buttons: u32,
	last_tx_bytes, last_tx_commands: u32,
	pressure_frames: u64,
	pressure_bytes, assets: u32,
	pending: bool,
}

Phase :: enum u32 {
	Begin, Receive, Execute, Prepare, Admit, Commit, Decode, Present, Done,
	Wait, Idle, Bad_Input, Bad_Output, Missing_Scanout, Rejected, Commit_Failed,
}

Transaction :: struct {
	phase: Phase,
	buttons, pressed, released, dt: u32,
	input_cap, command_cap: u32,
	fuel, remaining, refill, budget: u64,
	rc: i32,
	charged, scanout: bool,
}

@(private)
resume :: proc(t: ^Timeline, tx: ^Transaction) -> Phase {
	switch tx.phase {
	case .Begin:
		if t.pending { return .Admit }
		t.last_tx_bytes, t.last_tx_commands = 0, 0
		tx.pressed = tx.buttons &~ t.prev_buttons
		tx.released = t.prev_buttons &~ tx.buttons
		t.prev_buttons = tx.buttons
		return .Receive
	case .Receive:
		if tx.rc < 72 || u32(tx.rc) > tx.input_cap { return .Bad_Input }
		// Only an actual dispatch earns credit. Admission retries skip Receive.
		balance := min(tx.remaining, tx.budget)
		tx.fuel = balance + min(tx.budget-balance, tx.refill)
		return .Execute
	case .Execute:
		t.tick_id += 1
		t.time_units += tx.dt
		if tx.rc < 0 || u32(tx.rc) > tx.command_cap { return .Bad_Output }
		if tx.rc == 0 { return .Missing_Scanout if tx.scanout else .Idle }
		t.last_tx_bytes = u32(tx.rc)
		return .Prepare
	case .Prepare:
		if tx.rc < 0 { return .Rejected }
		t.last_tx_commands = u32(tx.rc)
		return .Admit
	case .Admit:
		t.pending = !tx.charged
		if t.pending {
			if t.pressure_frames < max(u64) { t.pressure_frames += 1 }
			t.pressure_bytes = t.assets
			return .Wait
		}
		return .Commit
	case .Commit: return .Commit_Failed if tx.rc < 0 else .Decode
	case .Decode: return .Present
	case .Present: return .Done
	case .Done, .Wait, .Idle, .Bad_Input, .Bad_Output, .Missing_Scanout, .Rejected, .Commit_Failed:
		return tx.phase
	}
	return tx.phase
}

transact :: proc(t: ^Timeline, tx: ^Transaction) {
	tx.phase = resume(t,tx)
}
