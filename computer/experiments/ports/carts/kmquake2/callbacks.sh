#!/bin/sh
# Run in the private source copy. Wasm checks exact indirect call signatures.
# Preserve direct calls and the upstream implementations behind typed adapters.
set -eu
for file in tfol/g_items.c tfol/g_abel_civspawner.c tfol/g_func.c tfol/g_monster.c tfol/g_trigger.c; do
    awk '
    BEGIN {
        split("doorknob_use pickable_use partyguest_use modelanim_use wallbutton_use flagpole_use photoitem_use use_civspawner lavashoot_use reynard_use trigger_push_use wallbutton_action", names)
    }
    /^void[ \t]/ {
        for(i in names){
            name=names[i]
            if ($0 ~ ("^void[ \t]+" name "[ \t]*\\(")) {
                print $0 ";"
                print "static void fe_" name "(edict_t *s, edict_t *other, edict_t *activator) {"
                print "    " name (name=="wallbutton_action"?"(s,other);":"(s);")
                print "}"
            }
        }
    }
    /->use[ \t]*=/ {
        for(i in names) sub(names[i]";","fe_"names[i]";")
    }
    /^void photoitem_normal/ {
        print "static void fe_bird_think(edict_t *s) { bird_die(s,s,s,0,s->s.origin); }"
    }
    /^gitem_t[ \t]+itemlist\[/ {
        print "static void fe_flag_drop(edict_t *s,gitem_t *i) { (void)CTFDrop_Flag(s,i); }"
    }
    {sub(/think=bird_die;/,"think=fe_bird_think;");sub(/CTFDrop_Flag,/,"fe_flag_drop,");print}
    ' "$file" > "$file.new"
    mv "$file.new" "$file"
done
sed -i '' 's/static int .*ovc_tell (/static long ovc_tell (/' client/snd_stream.c
sed -i '' '/^static void M_MenuSoundFunc/i\
static void fe_video(void *unused) { Menu_Video_f(); }
s/= Menu_Video_f;/= fe_video;/' ui/menu_options.c
sed -i '' '/^static void M_KeysBackCursorDrawFunc/{s/menuaction_s \*self/void *ptr/;n;a\
    menuaction_s *self = ptr;
}' ui/menu_options_keys.c
sed -i '' '/^#include "qcommon.h"/a\
static int fe_compare(const void *a, const void *b) { return Q_SortStrcmp((const char **)a,(const char **)b); }
s/, Q_SortStrcmp);/, fe_compare);/' qcommon/cmd.c qcommon/filesystem.c
