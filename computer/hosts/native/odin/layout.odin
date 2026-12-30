// Private in-process bindings. Compare aggregate sizes and alignment before
// sharing records. No part of this layout is a cartridge or save format.
package host

import "graphics"
import session "../../../shared/session"
import "platform"

@(export)
fb_native_layout :: proc "c"(group: u32, supplied: [^]int, count: int) -> bool {
	switch group {
	case 0:
        expected := [?]int{
            size_of(graphics.Probe), align_of(graphics.Probe),
            size_of(graphics.Trace), align_of(graphics.Trace),
            size_of(graphics.Effect), align_of(graphics.Effect),
            size_of(graphics.Plan), align_of(graphics.Plan),
            size_of(graphics.Slug), align_of(graphics.Slug),
            size_of(graphics.Slug_Batch), align_of(graphics.Slug_Batch),
            size_of(graphics.Layer_Draw), align_of(graphics.Layer_Draw),
            size_of(graphics.Viewport), align_of(graphics.Viewport),
            size_of(graphics.Route), align_of(graphics.Route),
            size_of(graphics.Control), align_of(graphics.Control),
            size_of(graphics.Scene), align_of(graphics.Scene),
            size_of(graphics.Span), align_of(graphics.Span),
            size_of(graphics.Composite), align_of(graphics.Composite),
            size_of(graphics.State), align_of(graphics.State),
            size_of(graphics.Pipeline), align_of(graphics.Pipeline),
            size_of(graphics.View), align_of(graphics.View),
            size_of(graphics.Run), align_of(graphics.Run),
            size_of(graphics.Transfer), align_of(graphics.Transfer),
            size_of(graphics.Store), align_of(graphics.Store),
            size_of(graphics.Pass), align_of(graphics.Pass),
            size_of(graphics.Attachment), align_of(graphics.Attachment),
            size_of(graphics.Mesh_Batch), align_of(graphics.Mesh_Batch),
            size_of(graphics.Triangle_Batch), align_of(graphics.Triangle_Batch),
            size_of(graphics.Group), align_of(graphics.Group),
            size_of(graphics.Image_Request), align_of(graphics.Image_Request),
            size_of(graphics.Buffer_Write), align_of(graphics.Buffer_Write),
            size_of(graphics.Row_Write), align_of(graphics.Row_Write),
            size_of(graphics.Surface_Create), align_of(graphics.Surface_Create),
            size_of(graphics.Surface_Write), align_of(graphics.Surface_Write),
            size_of(graphics.Mesh_Write), align_of(graphics.Mesh_Write),
            size_of(graphics.Rgba_Write), align_of(graphics.Rgba_Write),
            size_of(graphics.Indexed_Write), align_of(graphics.Indexed_Write),
            size_of(graphics.Readback), align_of(graphics.Readback),
            size_of(graphics.Query), align_of(graphics.Query),
            size_of(graphics.Submission), align_of(graphics.Submission),
        }
		if count != len(expected) { return false }
		for n,i in expected { if supplied[i] != n { return false } }
		return true
	case 1:
		expected := [?]int{
			size_of(session.Transaction), align_of(session.Transaction),
			size_of(session.Timeline), align_of(session.Timeline),
		}
		if count != len(expected) { return false }
		for n,i in expected { if supplied[i] != n { return false } }
		return true
	case 2:
		expected := [?]int{
			size_of(session.Grants), align_of(session.Grants),
			size_of(session.Event), align_of(session.Event),
			size_of(session.Instruction), align_of(session.Instruction),
			size_of(session.Step), align_of(session.Step),
			size_of(session.Clock), align_of(session.Clock),
			size_of(session.Observation), align_of(session.Observation),
			size_of(session.Surface), align_of(session.Surface),
			size_of(session.Presentation), align_of(session.Presentation),
		}
		if count != len(expected) { return false }
		for n,i in expected { if supplied[i] != n { return false } }
		return true
	case 3:
		expected := [?]int{
			size_of(session.Slots), align_of(session.Slots),
			size_of(session.Slot), align_of(session.Slot),
			size_of(session.Request), align_of(session.Request),
			size_of(session.Decision), align_of(session.Decision),
			size_of(session.Input), align_of(session.Input),
			size_of(session.Routed), align_of(session.Routed),
			size_of(session.Table), align_of(session.Table),
			size_of(session.Wire), align_of(session.Wire),
			size_of(session.Change), align_of(session.Change),
			size_of(session.Changed), align_of(session.Changed),
			size_of(session.Pair), align_of(session.Pair),
			size_of(session.Launch), align_of(session.Launch),
			size_of(session.Opening), align_of(session.Opening),
		}
		if count != len(expected) { return false }
		for n,i in expected { if supplied[i] != n { return false } }
		return true
	case 4:
		expected := [?]int{
			size_of(session.Display), align_of(session.Display),
			size_of(session.Display_Action), align_of(session.Display_Action),
			size_of(session.Pointer), align_of(session.Pointer),
		}
		if count != len(expected) { return false }
		for n,i in expected { if supplied[i] != n { return false } }
		return true
	case 6:
		expected := [?]int{
			size_of(session.Panel_Grant), align_of(session.Panel_Grant),
			size_of(session.Panel_State), align_of(session.Panel_State),
			size_of(session.Panel_Drive), align_of(session.Panel_Drive),
			size_of(session.Panel_Sample), align_of(session.Panel_Sample),
			size_of([]byte), align_of([]byte),
		}
		if count != len(expected) { return false }
		for n,i in expected { if supplied[i] != n { return false } }
		return true
	case 5:
		expected := [?]int{

			size_of(platform.Viewport), align_of(platform.Viewport),
			size_of(platform.Event), align_of(platform.Event),
			size_of([]byte), align_of([]byte),
		}
		if count != len(expected) { return false }
		for n,i in expected { if supplied[i] != n { return false } }
		return true
	}
	return false
}
