process.env.NODE_ENV = 'test';

const {
    sequelize,
    User, 
    Category,
    Product,
    Order,
    OrderItem
} = require('../src/models');

beforeAll(async () => {
    await sequelize.sync({ force: true });
});

beforeEach(async () => {
    await OrderItem.destroy({ where: {} });
    await Order.destroy({ where: {} });
    await Product.destroy({ where: {} });
    await Category.destroy({ where: {} });
    await User.destroy({ where: {} });
});

afterAll(async () => {
    await sequelize.close();
});

let seq = 0;
const next = () => ++seq;

const createUser = (overrides = {}) => 
    User.create({
        name: 'Test User',
        email: `user${next()}@example.com`,
        ...overrides
    });

const createCategory = (overrides = {}) => {
    const n = next();
    return Category.create({
        name: `Category ${n}`,
        slug: `category-${n}`,
        ...overrides
    });
};

const createProduct = async (overrides = {}) => {
    const categoryId =
    overrides.categoryId !== undefined
        ? overrides.categoryId
        : (await createCategory()).id;
    const n = next();
    return Product.create({
        name: `Product ${n}`,
        sku: `Product ${n}`,
        price: 100,
        stock: 10,
        ...overrides,
        categoryId
    })
}

const createOrder = (userId, overrides = {}) => 
    Order.create({ userId, ...overrides });

const createOrderItem = (orderId, productId, overrides = {}) =>
    OrderItem.create({
        orderId,
        productId,
        quantity: 1,
        unitPrice: 100,
        ...overrides
    });


describe('Уровень 1. Ограничения моделей', () => {
    test('1. создаёт пользователя с валидными данными и возвращает id, роль по умолчанию customer', async () => {
        const user = await User.create({
            name: 'Ivan',
            email: 'ivan@example.com'
        })

        expect(user.id).toBeDefined();
        expect(user.role).toBe('customer');
    });

    test('2. отклоняет создание пользователя с невалидным email', async () => {
        await expect(
            User.create({ name: 'Ivan', email: 'not-an-email' })
        ).rejects.toMatchObject({ name: 'SequelizeValidationError' });
    })

    test('3. отклоняет создание пользователя с дублирующимся email', async () => {
        await User.create({ name: 'Ivan', email: 'dup@example.com' });
        await expect(
            User.create({ name: 'Petr', email: 'dup@example.com' })
        ).rejects.toMatchObject({ name: 'SequelizeUniqueConstraintError' });
    });

    test('4. создает категорию и отклоняет дубликаты: slug и name независимо', async () => {
        const category = await Category.create({ name: 'Phones', slug: 'phones'});
        expect(category.id).toBeDefined();

        await expect(
            Category.create({ name: 'Other name', slug: 'phones' })
        ).rejects.toMatchObject({ name: 'SequelizeUniqueConstraintError' });

        await expect(
            Category.create({ name: 'Phones', slug: 'other-slug' })
        ).rejects.toMatchObject({ name: 'SequelizeUniqueConstraintError' });
    })

    test('5. отклоняет создание продукта с отрицательной ценой', async () => {
        const category = await createCategory();

        await expect(
            Product.create({
                name: 'Bad price',
                sku: 'BAD-1',
                price: -10,
                categoryId: category.id,
            })
        ).rejects.toMatchObject({ name: 'SequelizeValidationError' });
    });

    test('6. отклоняет создание продукта с отрицательным количеством на складе', async () => {
        const category = await createCategory();
        
        await expect(
            Product.create({
                name: 'Bad stock',
                sku: 'BAD-2',
                price: 10,
                stock: -5,
                categoryId: category.id,
            })
        ).rejects.toMatchObject({ name: 'SequelizeValidationError' });
    });

    test('7. создает продукт с валидной категорией и корректно связывает', async () => {
        const category = await createCategory();
        const product = await createProduct({ categoryId: category.id });

        expect(product.id).toBeDefined();
        expect(product.categoryId).toBe(category.id);
    });

    test('8. отклоняет создание продукта с несуществующей категорией', async () => {
        await expect(
            Product.create({
                name: 'Orphan',
                sku: 'ORPHAN-1',
                price: 10,
                categoryId: 9999,
            })
        ).rejects.toMatchObject({ name: 'SequelizeForeignKeyConstraintError' });
    });

    test('9. отклоняет создание OrderItem с quantity = 0', async () => {
        const user = await createUser();
        const order = await createOrder(user.id);
        const product = await createProduct();

        await expect(
            OrderItem.create({
                orderId: order.id,
                productId: product.id,
                quantity: 0,
                unitPrice: 100
            })
        ).rejects.toMatchObject({ name: 'SequelizeValidationError' });
    });

    test('10. отклоняет создание OrderItem с несуществующим productId', async () => {
        const user = await createUser();
        const order = await createOrder(user.id);

        await expect(
            OrderItem.create({
                orderId: order.id,
                productId: 9999,
                quantity: 1,
                unitPrice: 100
            })
        ).rejects.toMatchObject({ name: 'SequelizeForeignKeyConstraintError' });
    });
});

describe('Уровень 2. Каскады (CASCADE)', () => {
    test('11. удаление пользователя удаляет его заказы', async () => {
        const user = await createUser();
        await createOrder(user.id);
        await createOrder(user.id);
        expect(await Order.count({ where: { userId: user.id } })).toBe(2);

        await user.destroy();

        expect(await Order.count({ where: { userId: user.id } })).toBe(0);
    });

    test('12. удаление пользователя каскадно удаляет его заказы и позиции в заказах', async () => {
        const user = await createUser();
        const order1 = await createOrder(user.id);
        const order2 = await createOrder(user.id);
        const product = await createProduct();

        await createOrderItem(order1.id, product.id);
        await createOrderItem(order2.id, product.id);

        expect(await OrderItem.count()).toBe(2);

        await user.destroy();
        
        expect(await Order.count()).toBe(0);
        expect(await OrderItem.count()).toBe(0);
    });

    test('13. удаление заказа каскадно удаляет его позиции(проверка по конкретному заказу)', async () => {
        const user = await createUser();
        const order = await createOrder(user.id);
        const product = await createProduct();
        const otherOrder = await createOrder(user.id);

        await createOrderItem(order.id, product.id);
        await createOrderItem(order.id, product.id, { quantity: 2 });
        await createOrderItem(order.id, product.id, { quantity: 3 });
        await createOrderItem(otherOrder.id, product.id);

        expect(await OrderItem.count({ where: { orderId: order.id } })).toBe(3);
        
        await order.destroy();

        expect(await OrderItem.count({ where: { orderId: order.id } })).toBe(0);
        expect(await OrderItem.count({ where: { orderId: otherOrder.id } })).toBe(1);
    });

    test('14. удаление пользователя не затрагивает товары и категории', async () => {
        const user = await createUser();
        const product = await createProduct();
        await createProduct();
        const order = await createOrder(user.id);
        await createOrderItem(order.id, product.id);

        const productsBefore = await Product.count();
        const categoriesBefore = await Category.count();

        await user.destroy();

        expect(await Category.count()).toBe(categoriesBefore);
        expect(await Product.count()).toBe(productsBefore);
    });

    test('15. удаление заказа одного пользователя не затрагивает заказы другого пользователя', async () => {
        const user1 = await createUser();
        const user2 = await createUser();
        const order1 = await createOrder(user1.id);
        const order2 = await createOrder(user2.id);

        await order1.destroy();

        expect(await Order.count({ where: { userId: user1.id } })).toBe(0);
        expect(await Order.count({ where: { userId: user2.id } })).toBe(1);
        expect(await Order.findByPk(order2.id)).not.toBeNull();
    });
});


describe('Уровень 3. Ограничения RESTRICT', () => {
    test('16. отклоняет удаление категории, если есть связанные продукты', async () => {
        const category = await createCategory();
        await createProduct({ categoryId: category.id });

        await expect(category.destroy()).rejects.toMatchObject({ name: 'SequelizeForeignKeyConstraintError' });
        expect(await Category.count()).toBe(1);
    });

    test('17. можно удалить категорию после удаления всех ее товаров', async () => {
        const category = await createCategory();
        await createProduct({ categoryId: category.id });
        await createProduct({ categoryId: category.id });

        await Product.destroy({ where: { categoryId: category.id } });
        await category.destroy();

        expect(await Category.count()).toBe(0);
    });

    test('18. нельзя удалить товар, который есть в заказе', async () => {
        const user = await createUser();
        const product = await createProduct();
        const order = await createOrder(user.id);
        await createOrderItem(order.id, product.id);

        await expect(product.destroy()).rejects.toMatchObject({ name: 'SequelizeForeignKeyConstraintError' });
        expect(await Product.count()).toBe(1);
    });

    test('19. можно удалить товар, который не входит ни в один заказ', async () => {
        const product = await createProduct();

        await expect(product.destroy()).resolves.toBeDefined();
        expect(await Product.count()).toBe(0);
    });

    test('20. удаление заказа снимает RESTRICT с товара', async () => {
        const user = await createUser();
        const product = await createProduct();
        const order = await createOrder(user.id);
        await createOrderItem(order.id, product.id);

        await expect(product.destroy()).rejects.toMatchObject({ name: 'SequelizeForeignKeyConstraintError' });

        await order.destroy();

        await expect(product.destroy()).resolves.toBeDefined();
        expect(await Product.count()).toBe(0);
    });
    
});

describe('Уровень 4. Ассоциации и агрегаты', () => {
    test('21. Order.findAll с include items и product возвращает полную структуру заказа', async () => {
        const user = await createUser();
        const product = await createProduct({ name: 'Laptop'});
        const order = await createOrder(user.id);
        await createOrderItem(order.id, product.id, { quantity: 3});
        
        const orders = await Order.findAll({
            include: [
                {
                    model: OrderItem,
                    as: 'items',
                    include: [{ model: Product, as: 'product' }],
                },
            ],
        });

        expect(orders).toHaveLength(1);
        expect(orders[0].items).toHaveLength(1);
        expect(orders[0].items[0].product.name).toBe('Laptop');
        expect(orders[0].items[0].quantity).toBe(3);
    });

    test('22. User.findByPk с include orders и вложенным items возвращает все заказы пользователя с их позициями', async () => {
        const user = await createUser();
        const product1 = await createProduct({ name: 'Laptop'});
        const product2 = await createProduct({ name: 'Mouse'});
        const order1 = await createOrder(user.id);
        const order2 = await createOrder(user.id);
        await createOrderItem(order1.id, product1.id);
        await createOrderItem(order1.id, product2.id, { quantity: 2});
        await createOrderItem(order2.id, product2.id);

        const found = await User.findByPk(user.id, {
            include: [
                {
                    model: Order,
                    as: 'orders',
                    include: [
                        {
                            model: OrderItem,
                            as: 'items', 
                        }],
                },
            ],
        });

        expect(found.orders).toHaveLength(2);
        expect(found.orders[0].items).toBeDefined();
        expect(Array.isArray(found.orders[0].items)).toBe(true);

        const totalItems = found.orders.reduce((sum, order) => sum + order.items.length, 0);
        expect(totalItems).toBe(3);
    });

    test('23. Product.findAll с include category и where по slug возвращает только товары этой категории', async () => {
        const phones = await createCategory({ name: 'Phones', slug: 'phones' });
        const laptops = await createCategory({ name: 'Laptops', slug: 'laptops' });
        await createProduct({ categoryId: phones.id });
        await createProduct({ categoryId: phones.id });
        await createProduct({ categoryId: laptops.id });

        const products = await Product.findAll({
            include: [
                {
                    model: Category,
                    as: 'category',
                    where: { slug: 'phones' },
                },
            ],
        });

        expect(products).toHaveLength(2);
        products.forEach(product => {
            expect(product.category.slug).toBe('phones');
        });
    });

    test('24. Product.findAll с active: false возвращает только неактивные товары', async () => {
        const category = await createCategory();
        await createProduct({ categoryId: category.id, active: true });
        await createProduct({ categoryId: category.id, active: true });
        await createProduct({ categoryId: category.id, active: false });

        const inactive = await Product.findAll({ where: { active: false } });

        expect(inactive).toHaveLength(1);
        expect(inactive[0].active).toBe(false);
    });
});
