//------------------------------------------------------------------------------
import type { Quat, Vec3 } from "@3dverse/livelink.core";
import type { Transform } from "@livelink.base/scene/Transform";

/**
 * A transform field: `position`, `orientation`, `scale` or `eulerOrientation`.
 */
type TransformField = keyof Transform;

/**
 * @internal
 *
 * A live, writable view of a transform the entity stores elsewhere, its local or its global one.
 *
 * Reading a field, or an element of it, reads the current value. Writing an element, or a whole
 * field, writes the field back through the entity, which flags it. The view and its arrays keep
 * their identity for the entity's lifetime, as UI frameworks comparing references need.
 */
export class TransformView implements Transform {
    /**
     * Reads the current value of a field.
     */
    readonly #read: (field: TransformField) => ReadonlyArray<number>;

    /**
     * Writes a whole field back.
     */
    readonly #write: (field: TransformField, values: Array<number>) => void;

    /**
     * The arrays handed out, one live proxy per field.
     */
    readonly #fields: Transform;

    /**
     * @param params.read - Reads the current value of a field.
     * @param params.write - Writes a whole field back through the entity.
     */
    constructor({
        read,
        write,
    }: {
        read: (field: TransformField) => ReadonlyArray<number>;
        write: (field: TransformField, values: Array<number>) => void;
    }) {
        this.#read = read;
        this.#write = write;
        this.#fields = {
            position: this.#liveArray("position", 3) as Vec3,
            orientation: this.#liveArray("orientation", 4) as Quat,
            scale: this.#liveArray("scale", 3) as Vec3,
            eulerOrientation: this.#liveArray("eulerOrientation", 3) as Vec3,
        };
    }

    get position(): Vec3 {
        return this.#fields.position;
    }

    set position(value: Vec3) {
        this.#write("position", [...value]);
    }

    get orientation(): Quat {
        return this.#fields.orientation;
    }

    set orientation(value: Quat) {
        this.#write("orientation", [...value]);
    }

    get scale(): Vec3 {
        return this.#fields.scale;
    }

    set scale(value: Vec3) {
        this.#write("scale", [...value]);
    }

    get eulerOrientation(): Vec3 {
        return this.#fields.eulerOrientation;
    }

    set eulerOrientation(value: Vec3) {
        this.#write("eulerOrientation", [...value]);
    }

    /**
     * An array whose elements read the field's current value, and whose element writes write the
     * field back.
     */
    #liveArray(field: TransformField, length: number): Array<number> {
        const current = (): ReadonlyArray<number> => this.#read(field);

        return new Proxy(new Array<number>(length).fill(0), {
            get: (_, property): unknown => Reflect.get(current(), property),
            has: (_, property): boolean => Reflect.has(current(), property),
            ownKeys: (): Array<string | symbol> => Reflect.ownKeys(current()),
            getOwnPropertyDescriptor: (_, property): PropertyDescriptor | undefined => {
                const descriptor = Reflect.getOwnPropertyDescriptor(current(), property);
                // Described as the proxy's own target holds them, writable, the elements
                // configurable, as proxies require: the value read may be a frozen array.
                return (
                    descriptor && {
                        ...descriptor,
                        writable: true,
                        configurable: property === "length" ? false : true,
                    }
                );
            },
            set: (_, property, value): boolean => {
                const index = typeof property === "string" ? Number(property) : NaN;
                if (!Number.isInteger(index) || index < 0 || index >= length) {
                    return false;
                }

                const values = [...current()];
                values[index] = value;
                this.#write(field, values);
                return true;
            },
        });
    }
}
