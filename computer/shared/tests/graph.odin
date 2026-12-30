package tests

import "core:testing"
import "../graph"
import "../studio"
import "../../sdk/odin/audio"

@(test)
patch :: proc(t:^testing.T) {
    nodes:[len(studio.RACK)+1]graph.Node
    edges:[48]graph.Edge
    queue:[len(nodes)]int
    g:=graph.Graph{nodes=nodes[:],edges=edges[:],queue=queue[:]}
    for _,i in studio.RACK { _=graph.node(&g,{studio.AUDIO_KEY,u32(i)}) }
    c:=graph.node(&g,{studio.MATERIAL_KEY,3})
    colour:=graph.Port{c,0,.Colour,true}
    p:=audio.initial()
    r:=studio.initial()
    testing.expect(t,studio.edges(&g,p.instrument,r))
    testing.expect(t,!graph.accepts(&g,studio.output(9),studio.input(4))) // Echo -> its source
    testing.expect(t,!graph.accepts(&g,studio.output(8),studio.input(studio.LEVEL_IN)))
    testing.expect(t,graph.accepts(&g,studio.output(8),studio.input(studio.ENV_IN)))
    testing.expect(t,graph.accepts(&g,studio.output(studio.ENV_OUT),studio.input(studio.LEVEL_IN)))
    testing.expect(t,graph.accepts(&g,colour,studio.input(studio.COLOUR_IN)))
    testing.expect(t,!graph.accepts(&g,colour,studio.input(studio.LEVEL_IN)))
    testing.expect(t,!studio.set(&r,studio.FOLLOW,1))
    testing.expect(t,!studio.set(&r,studio.FOLLOW,1000))
    testing.expect(t,!studio.set(&r,studio.LEVEL_TRIM,101))
    testing.expect(t,studio.set(&r,studio.FOLLOW,9))
    peaks:=[8]f32{4=0.1}
    testing.expect(t,studio.level(r,peaks)==0)
    testing.expect(t,studio.set(&r,studio.DIMMER,studio.ENV_OUT+1))
    testing.expect(t,abs(studio.level(r,peaks)-0.75)<0.0001)
    testing.expect(t,studio.set(&r,studio.LEVEL_TRIM,0))
    testing.expect(t,studio.level(r,peaks)==0)
}

@(test)
canvas :: proc(t:^testing.T) {
    origin:=[2]f32{-200,320}
    p:=[2]f32{600,-90}
    offset:=[2]f32{7,11}
    for z in ([3]f32{0.25,1,1.5}) {
        pointer:=graph.screen(p,origin,z,30)+offset
        testing.expect(t,graph.placement(pointer,offset,origin,z,30)==p)
    }
}
