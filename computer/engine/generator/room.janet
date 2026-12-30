# Interior face coordinates, in the generator's local frame. Adjacent rooms
# share a face value. Finish dimensions never include the wall thickness.
(defn g/room [west floor near east ceiling far]
  (assert (and (< west east) (< floor ceiling) (< near far)) "invalid room bounds")
  {:west west :east east :floor floor :ceiling ceiling :near near :far far
   :center-x (* 0.5 (+ west east)) :center-z (* 0.5 (+ near far))})

# Divide the clear interval evenly. Pass both ends of each bay to the
# builder so adjacent modules share the very same boundary.
(defn g/bays [start end pitch build-bay]
  (assert (and (< start end) (> pitch 0)) "invalid bay interval")
  (def n (math/ceil (/ (- end start) pitch)))
  (var a start)
  (for i 0 n
    (def b (if (= (+ i 1) n) end (+ start (* (- end start) (/ (+ i 1) n)))))
    (build-bay i a b)
    (set a b)))

# Mounted inside a room, full length along a wall, bearing on floor or ceiling.
(defn g/edge [room wall bearing width height opts]
  (def x0 (room :west))
  (def x1 (room :east))
  (def z0 (room :near))
  (def z1 (room :far))
  (def y0 (room :floor))
  (def y1 (room :ceiling))
  (assert (and (or (= bearing :floor) (= bearing :ceiling))
               (or (= wall :west) (= wall :east) (= wall :near) (= wall :far))
               (> height 0) (<= height (- y1 y0)) (> width 0)
               (<= width (if (or (= wall :west) (= wall :east)) (- x1 x0) (- z1 z0))))
          "invalid room edge section")
  (g/box [(if (= wall :east) (- x1 width) x0)
          (if (= bearing :ceiling) (- y1 height) y0)
          (if (= wall :far) (- z1 width) z0)]
         [(if (= wall :west) (+ x0 width) x1)
          (if (= bearing :floor) (+ y0 height) y1)
          (if (= wall :near) (+ z0 width) z1)] opts))
