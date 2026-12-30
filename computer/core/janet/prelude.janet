(defn clamp [x lo hi]
  (if (< x lo) lo (if (> x hi) hi x)))

(defn lerp [a b t]
  (+ a (* (- b a) t)))

(def deg->rad-k (/ math/pi 180.0))
(def rad->deg-k (/ 180.0 math/pi))

(defn deg->rad [deg] (* deg deg->rad-k))
(defn rad->deg [rad] (* rad rad->deg-k))

(defn v+ [a b]
  [(+ (get a 0 0) (get b 0 0))
   (+ (get a 1 0) (get b 1 0))
   (+ (get a 2 0) (get b 2 0))])

(defn v- [a b]
  [(- (get a 0 0) (get b 0 0))
   (- (get a 1 0) (get b 1 0))
   (- (get a 2 0) (get b 2 0))])

(defn v* [v s]
  [(* (get v 0 0) s)
   (* (get v 1 0) s)
   (* (get v 2 0) s)])

(defn vdot [a b]
  (+ (* (get a 0 0) (get b 0 0))
     (* (get a 1 0) (get b 1 0))
     (* (get a 2 0) (get b 2 0))))

(defn vcross [a b]
  (let [ax (get a 0 0) ay (get a 1 0) az (get a 2 0)
        bx (get b 0 0) by (get b 1 0) bz (get b 2 0)]
    [(- (* ay bz) (* az by))
     (- (* az bx) (* ax bz))
     (- (* ax by) (* ay bx))]))

(defn vlen [v]
  (math/sqrt (vdot v v)))

(defn vdist [a b]
  (vlen (v- a b)))

(defn vnorm [v]
  (let [l (vlen v)]
    (if (> l 0.000001)
      (v* v (/ 1.0 l))
      [0 0 0])))

(defn kv3/vec2 [x y] {:__kv3_type :vec2 :v [x y]})
(defn kv3/vec3 [x y z] {:__kv3_type :vec3 :v [x y z]})
(defn kv3/color [r g b &opt a] {:__kv3_type :color :v [r g b (if (nil? a) 1.0 a)]})
(defn kv3/ref [kind target] {:__kv3_type :ref :kind kind :target target})
