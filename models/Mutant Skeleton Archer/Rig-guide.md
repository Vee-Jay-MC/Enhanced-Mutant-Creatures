# Mutant Skeleton Archer rig

Animate the groups in Blockbench. R and L follow the archer's own right and left. The crossbow is on the right. Keep the existing bone rotations as the rest pose.

## Movement

- Move Root for travel and Pelvis for body height and weight shifts. The legs and Spine follow Pelvis.
- Spread bends across Spine, Lumbar and Chest. Use the paired Rib groups for subtle breathing.
- Lead a look with Neck, then turn Skull. Mandible opens the entire metal jaw. Crest follows Neck and can be adjusted behind the head. Eye_L and Eye_R move the cyan inserts.
- Use Thigh, Shin and Foot for each stride. Ball bends the forefoot and Toes curls the tips. Key foot placement manually.

## Arms and equipment

- Start with Shoulder for a shrug or reach, then UpperArm and Forearm. Twist rolls the forearm in its local frame. Hand controls the wrist.
- Armor moves the plate and horn together. Counter-rotate it when raising an arm to clear the skull. Skirt controls the lower overlapping plates.
- Curl Index, Middle and Outer on the left hand, then their Mid and Tip joints. Thumb_L and ThumbTip_L are separate.
- Aim with the right arm. Hand_R carries Crossbow. Reserve Crossbow for fine aim and recoil.
- Prod_L and Prod_R flex the limbs. Cord_L and Cord_R pivot at the string ends. Key both halves together with the limbs and Latch. Bolt stays parented to Crossbow, so use a separate projectile for independent flight.
- QuiverMount pivots at the upper clip. Keep sway small so the lower clip stays seated. Arrow_1 through Arrow_3 can move independently.

## Tested starting poses

These rotation offsets are in degrees in Blockbench X, Y, Z order. The pose sheet shows temporary tests. The current model contains 46 animations. See [the animation guide](Animation-guide.md) for the finished clips and event timings.

| Bone | Stride | Aim |
| --- | --- | --- |
| Thigh_L | 32, 0, 0 | 0, 0, 0 |
| Shin_L | -49, 0, 0 | 0, 0, 0 |
| Shoulder_R | 0, 0, 0 | 6, 0, 3 |
| UpperArm_R | 22, 0, 8 | 42, 0, 4 |
| Armor_R | 0, 0, 0 | -26, 0, -2 |
| Forearm_R | 0, 0, 0 | 11, 0, 0 |
| Hand_R | 0, 0, 0 | -3, 0, 0 |
| Mandible | 0, 0, 0 | -22, 0, 0 |

This is a forward-kinematics rig. Foot contacts, string tension and equipment clearance require manual keyframes.

